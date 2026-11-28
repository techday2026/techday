"""Editable agent rules (Cấu hình, kit v3.2) without touching the vendored kit.

The kit stays unmodified in kit/promo-advisor. app/kit.py runs the scripts from a runtime copy of it;
this module writes that copy's knowledge/*.yaml as "kit default + overrides stored in the DB", so every
script picks the change up on its next call (they read YAML on each run). Each instance compares the DB's
override version before work (`ensure_current`), so several instances converge without a restart.

Only numbers and booleans under the sections in EDITABLE can change; a value keeps its type, numbers
must be finite and >= 0, and LOCKED paths (agent_can_approve) never change.
"""

import math
import re
import threading
from pathlib import Path
from typing import Any

import yaml

from app import kit

# file (glob) -> top-level sections whose number / boolean leaves are editable ("" = whole file)
EDITABLE: dict[str, tuple[str, ...]] = {
    "objectives/*.yaml": ("voucher_rules", "scoring_weights"),
    "common.yaml": ("guardrails",),
    "design.yaml": ("budget", "benchmark"),
    "target.yaml": ("guardrails", "selection", "reach_score"),
    "monitor.yaml": ("thresholds", "automation"),
    "flow.yaml": ("",),
}
LOCKED = {"flow.yaml:agent_can_approve"}  # the agent never approves, whatever the config says
MAX_NUMBER = 1e12

# Config screen tabs (ui_copy.yaml config_screen.tabs, in order) -> files shown there.
TABS: list[tuple[str, ...]] = [
    ("objectives/*.yaml",),
    ("common.yaml", "design.yaml"),
    ("target.yaml",),
    ("monitor.yaml",),
    ("flow.yaml",),
]


class ConfigError(Exception):
    """Rejected change; the message is safe to show the user."""


def _files() -> list[str]:
    out = []
    for pattern in EDITABLE:
        if "*" in pattern:
            out += [
                p.relative_to(kit.KIT_KNOWLEDGE).as_posix()
                for p in sorted(kit.KIT_KNOWLEDGE.glob(pattern))
            ]
        else:
            out.append(pattern)
    return out


def _sections(file: str) -> tuple[str, ...]:
    return EDITABLE["objectives/*.yaml"] if file.startswith("objectives/") else EDITABLE[file]


def _default(file: str) -> Any:
    return yaml.safe_load((kit.KIT_KNOWLEDGE / file).read_text("utf-8"))


def _comments(file: str) -> dict[str, str]:
    """`key: value  # comment` lines of a block-style YAML file, keyed by their dotted path."""
    out: dict[str, str] = {}
    stack: list[tuple[int, str]] = []
    for line in (kit.KIT_KNOWLEDGE / file).read_text("utf-8").splitlines():
        m = re.match(r"^(\s*)([A-Za-z_][\w]*):(.*)$", line)
        if not m:
            continue
        indent, key, rest = len(m.group(1)), m.group(2), m.group(3)
        while stack and stack[-1][0] >= indent:
            stack.pop()
        path = ".".join([k for _, k in stack] + [key])
        if "#" in rest:
            out[path] = rest.split("#", 1)[1].strip()
        if not rest.split("#", 1)[0].strip():
            stack.append((indent, key))
    return out


def _leaves(node: Any, prefix: str) -> list[tuple[str, Any]]:
    if isinstance(node, bool) or (isinstance(node, (int, float)) and not isinstance(node, bool)):
        return [(prefix, node)]
    if isinstance(node, dict):
        return [
            x for k, v in node.items() for x in _leaves(v, f"{prefix}.{k}" if prefix else str(k))
        ]
    if isinstance(node, list):
        return [x for i, v in enumerate(node) for x in _leaves(v, f"{prefix}.{i}")]
    return []


def editable_fields() -> dict[str, dict[str, Any]]:
    """path ("file:dotted.key") -> {file, key, default, kind, help}."""
    out: dict[str, dict[str, Any]] = {}
    for file in _files():
        data = _default(file)
        notes = _comments(file)
        for section in _sections(file):
            node = data if section == "" else data.get(section)
            if node is None:
                continue
            for key, value in _leaves(node, section):
                path = f"{file}:{key}"
                out[path] = {
                    "path": path,
                    "file": file,
                    "key": key,
                    "default": value,
                    "kind": "bool" if isinstance(value, bool) else "number",
                    "help": notes.get(key, ""),
                    "locked": path in LOCKED,
                }
    return out


def validate(path: str, value: Any) -> Any:
    field = editable_fields().get(path)
    if field is None:
        raise ConfigError(f"không sửa được trường này: {path}")
    if field["locked"]:
        raise ConfigError(f"trường bị khoá: {path}")
    if value is None:
        return None
    if field["kind"] == "bool":
        if not isinstance(value, bool):
            raise ConfigError(f"{path}: cần bật/tắt (true/false)")
        return value
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ConfigError(f"{path}: cần một số")
    if value < 0 or value > MAX_NUMBER:
        raise ConfigError(f"{path}: số phải từ 0 trở lên")
    if isinstance(field["default"], int) and not float(value).is_integer():
        raise ConfigError(f"{path}: cần số nguyên")
    return int(value) if isinstance(field["default"], int) else float(value)


def _set(data: Any, key: str, value: Any) -> None:
    parts = key.split(".")
    node = data
    for p in parts[:-1]:
        node = node[int(p)] if isinstance(node, list) else node[p]
    last = parts[-1]
    if isinstance(node, list):
        node[int(last)] = value
    else:
        node[last] = value


def write_runtime(overrides: dict[str, Any]) -> None:
    """Rewrites the runtime copy's knowledge files: kit default + overrides (unchanged files are copied as is)."""
    by_file: dict[str, dict[str, Any]] = {}
    for path, value in overrides.items():
        file, key = path.split(":", 1)
        by_file.setdefault(file, {})[key] = value
    for file in _files():
        src = kit.KIT_KNOWLEDGE / file
        dst = kit.KNOWLEDGE / file
        if file not in by_file:
            dst.write_text(src.read_text("utf-8"), "utf-8")
            continue
        data = _default(file)
        for key, value in by_file[file].items():
            _set(data, key, value)
        header = f"# Runtime copy: kit default + {len(by_file[file])} override(s) from the app's Cấu hình page.\n"
        dst.write_text(header + yaml.safe_dump(data, allow_unicode=True, sort_keys=False), "utf-8")
    kit.reload_knowledge()


# ---------------------------------------------------------------------------
_lock = threading.Lock()
_applied_version: str | None = None


def ensure_current(store: Any) -> bool:
    """Brings the runtime knowledge in line with the DB. True when it changed."""
    global _applied_version
    version = store.config_version()
    if version == _applied_version:
        return False
    with _lock:
        if version == _applied_version:
            return False
        overrides = store.load_overrides()
        # Drop overrides for fields that a newer kit no longer has (or no longer allows).
        fields = editable_fields()
        write_runtime(
            {p: v for p, v in overrides.items() if p in fields and not fields[p]["locked"]}
        )
        _applied_version = version
        return True


def apply_changes(store: Any, changes: list[tuple[str, Any]]) -> list[dict[str, Any]]:
    """Validates all, then stores them together; None resets a field to the kit default."""
    clean = [(path, validate(path, value)) for path, value in changes]
    current = store.load_overrides()
    fields = editable_fields()
    entries = []
    for path, value in clean:
        before = current.get(path, fields[path]["default"])
        after = fields[path]["default"] if value is None else value
        if before == after and (value is None) == (path not in current):
            continue
        entries.append({"path": path, "before": before, "after": after, "reset": value is None})
    store.save_overrides(
        [(e["path"], None if e["reset"] else e["after"]) for e in entries], entries
    )
    ensure_current(store)
    return entries


def view(store: Any) -> dict[str, Any]:
    """Config page payload: editable fields per tab (with current value), read-only context, history."""
    ensure_current(store)
    overrides = store.load_overrides()
    fields = editable_fields()
    tabs = []
    for files in TABS:
        rows = []
        for f in fields.values():
            if any(Path(f["file"]).match(pattern) for pattern in files):
                rows.append(
                    {
                        **f,
                        "value": overrides.get(f["path"], f["default"]),
                        "changed": f["path"] in overrides,
                    }
                )
        tabs.append({"files": list(files), "fields": rows})
    objectives = {
        f.stem: {"label": d.get("label", f.stem), "eligibility": d.get("eligibility", {})}
        for f in sorted(kit.KIT_KNOWLEDGE.glob("objectives/*.yaml"))
        for d in [yaml.safe_load(f.read_text("utf-8"))]
    }
    return {
        "kit_version": kit.kit_version(),
        "tabs": tabs,
        "objectives": objectives,
        "history": store.config_history(100),
    }
