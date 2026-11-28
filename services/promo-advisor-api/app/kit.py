"""Thin wrapper over the DA kit in kit/promo-advisor (scripts are kept unmodified).

The scripts run from a runtime copy of the kit (RUNTIME_DIR) whose knowledge/*.yaml app/knowledge.py
rewrites with the Cấu hình page's overrides; the vendored kit itself is never written to.

benchmark / design_plan / replay / monitor / estimate_change are imported in-process; s4_target only has
a CLI, so it runs as a subprocess with JSON files, the same way the kit's own run_pipeline.py does.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from functools import lru_cache
from pathlib import Path
from types import FunctionType
from typing import Any

SERVICE_DIR = Path(__file__).resolve().parents[1]
KIT_DIR = SERVICE_DIR / "kit" / "promo-advisor"
KIT_KNOWLEDGE = KIT_DIR / "knowledge"
# Runtime copy (scripts + knowledge + mock data); KIT_RUNTIME_DIR pins it, else a fresh temp dir.
RUNTIME_DIR = (
    Path(os.environ.get("KIT_RUNTIME_DIR") or tempfile.mkdtemp(prefix="promo-advisor-kit-"))
    / "promo-advisor"
)
shutil.copytree(
    KIT_DIR,
    RUNTIME_DIR,
    ignore=shutil.ignore_patterns("tests", "__pycache__"),
    dirs_exist_ok=True,
)
KNOWLEDGE = RUNTIME_DIR / "knowledge"
SCRIPTS = RUNTIME_DIR / "scripts"
S4_TIMEOUT_SECONDS = 30

if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import benchmark as _bm  # noqa: E402
import design_plan as _dp  # noqa: E402
import estimate_change as _ec  # noqa: E402
import monitor as _monitor  # noqa: E402
import replay as _replay  # noqa: E402

from app import kitdata  # noqa: E402

# The kit's data comes from Postgres (app/kitdata.py): the in-process scripts' read_csv reads the kit_*
# tables; s4_target gets the same through app/s4_runner.py.
kitdata.patch_readers(_bm, _replay)


class KitError(Exception):
    """A kit script rejected its input or failed; the message is safe to show the user."""


def _guard(fn, *args, **kwargs) -> Any:
    try:
        return fn(*args, **kwargs)
    except SystemExit as e:  # the kit reports bad input with SystemExit(message)
        raise KitError(str(e.code)) from None
    except (KeyError, ValueError, TypeError) as e:
        raise KitError(f"{type(e).__name__}: {e}") from None


def get_industry_benchmark(inp: dict[str, Any]) -> dict[str, Any]:
    return _guard(_bm.get_industry_benchmark, inp)


def design_plan(
    inp: dict[str, Any],
    preference: str = "balanced",
    min_spend_factor: float = 1.0,
    reach_by_option: dict[str, float] | None = None,
) -> dict[str, Any]:
    return _guard(
        _dp.design,
        inp,
        preference=preference,
        min_spend_factor=min_spend_factor,
        reach_by_option=reach_by_option,
    )


def suggest_target(
    plan: dict[str, Any],
    location: str | None = None,
    ages: list[str] | None = None,
    gender: str | None = None,
    custom_relations: list[str] | None = None,
    custom_habit: str = "all",
    custom_near_only: bool = False,
) -> dict[str, Any]:
    """custom_* add the user-picked audience (targeting.custom), v3.1; None keeps the 3 sets only."""
    options = [plan["primary"]] + ([plan["secondary"]] if plan.get("secondary") else [])
    s3 = {"objective": plan["plan_version_inputs"]["objective"], "options": options}
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        (tmp / "s1.json").write_text(json.dumps(plan["profile"], ensure_ascii=False), "utf-8")
        (tmp / "s3.json").write_text(json.dumps(s3, ensure_ascii=False), "utf-8")
        cmd = [
            sys.executable,
            "-m",
            "app.s4_runner",
            "--profile",
            str(tmp / "s1.json"),
            "--options",
            str(tmp / "s3.json"),
            "--out",
            str(tmp / "s4.json"),
        ]
        if location:
            cmd += ["--location", location]
        if ages:
            cmd += ["--ages", ",".join(ages)]
        if gender:
            cmd += ["--gender", gender]
        if custom_relations:
            cmd += [
                "--custom-relations",
                ",".join(custom_relations),
                "--custom-habit",
                custom_habit,
            ]
            if custom_near_only:
                cmd.append("--custom-near-only")
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=S4_TIMEOUT_SECONDS,
                cwd=SERVICE_DIR,
                env={
                    **os.environ,
                    "PYTHONIOENCODING": "utf-8",
                    "KIT_SCRIPTS": str(SCRIPTS),
                    "PYTHONPATH": str(SERVICE_DIR),
                },
            )
        except subprocess.TimeoutExpired:
            raise KitError("suggest_target quá thời gian") from None
        if proc.returncode != 0:
            lines = [ln for ln in proc.stderr.strip().splitlines() if ln.strip()]
            raise KitError(lines[-1] if lines else f"s4_target exit {proc.returncode}")
        return json.loads((tmp / "s4.json").read_text("utf-8"))


def fetch_campaign_performance(campaign_id: str, through_day: int) -> dict[str, Any]:
    return _guard(_replay.run, campaign_id, through_day, _replay.DEFAULT_DIR)


def replay_rows(camp: dict[str, Any], rows: list[dict[str, Any]], day: int) -> dict[str, Any]:
    """Run the unchanged kit on this campaign's rows, with a request-local reader.

    Copy the function globals instead of patching the shared module: simultaneous campaigns
    must never see each other's simulated data or replace the PostgreSQL reader.
    """

    def read(path: Path) -> list[dict[str, Any]]:
        return [camp] if path.name == "replay_campaigns.csv" else rows

    run = FunctionType(_replay.run.__code__, {**_replay.run.__globals__, "read_csv": read})
    return _guard(run, camp["campaign_id"], day, _replay.DEFAULT_DIR)


def monitor_campaign(
    replay_out: dict[str, Any], done: list[str], status: str = "running"
) -> dict[str, Any]:
    return _guard(_monitor.suggest, replay_out, None, done, status)


def replay_campaigns() -> dict[str, dict[str, str]]:
    return {row["campaign_id"]: row for row in kitdata.rows("replay_campaigns")}


def running_campaign(campaign_id: str, margin_pct: float | None) -> dict[str, Any]:
    """The running campaign in estimate_change's input shape, from replay_campaigns.csv.

    The table keeps only the effective discount, so only fixed_amount vouchers can be rebuilt.
    """
    row = replay_campaigns().get(campaign_id)
    if row is None:
        raise KitError(f"campaign_id không có trong replay_campaigns.csv: {campaign_id}")
    if row["voucher_type"] != "fixed_amount":
        raise KitError(f"chưa ước tính được voucher {row['voucher_type']} của {campaign_id}")
    camp: dict[str, Any] = {
        "industry": row["industry"],
        "scale": row["scale"],
        "objective": row["objective"],
        "aov": float(row["merchant_aov"]),
        "budget": float(row["planned_budget"]),
        "duration_days": int(row["duration_days"]),
        "voucher": {
            "voucher_type": "fixed_amount",
            "voucher_scope": "bill",
            "discount_amount": float(row["effective_discount"]),
            "discount_pct": None,
            "cap_amount": None,
            "min_spend": float(row["min_spend"]),
        },
    }
    if margin_pct is not None:
        camp["margin_pct"] = margin_pct
    return camp


def estimate_campaign_change(
    camp: dict[str, Any], replay_out: dict[str, Any], change: dict[str, Any]
) -> dict[str, Any]:
    return _guard(_ec.estimate, camp, replay_out, change)


def _yaml(rel: str) -> Any:
    import yaml

    return yaml.safe_load((KNOWLEDGE / rel).read_text("utf-8"))


def monitor_actions() -> list[str]:
    return list(_yaml("monitor.yaml")["actions"])


@lru_cache(maxsize=1)
def ui_config() -> dict[str, Any]:
    """v3.1/v3.2 copy and flow switches shared by the web and the agent (knowledge/*.yaml)."""
    mon = _yaml("monitor.yaml")
    return {
        "copy": _yaml("ui_copy.yaml"),
        "flow": _yaml("flow.yaml"),
        "thresholds": mon["thresholds"],
        "automation": mon["automation"],
        "actions": mon["actions"],
        "rules": mon["rules"],
        "data_levels": mon["data_levels"],
    }


def reload_knowledge() -> None:
    """Forget cached knowledge after app/knowledge.py rewrote the runtime YAML."""
    ui_config.cache_clear()
    catalog.cache_clear()


def kit_version() -> str:
    text = (KIT_DIR / "SKILL.md").read_text("utf-8")
    return "v3.2" if "v3.2" in text else "v3.1" if "v3.1" in text else "v3"


def age_groups() -> list[str]:
    import yaml

    cfg = yaml.safe_load((KNOWLEDGE / "target.yaml").read_text("utf-8"))
    return list(cfg["demographic_share"]["age_group"])


@lru_cache(maxsize=1)
def catalog() -> dict[str, Any]:
    """Choices for the UI form, read from the kit (labels, districts, mock merchants)."""
    import yaml

    knowledge = KNOWLEDGE
    ind = yaml.safe_load((knowledge / "industry_defaults.yaml").read_text("utf-8"))
    objectives = []
    for f in sorted((knowledge / "objectives").glob("*.yaml")):
        cfg = yaml.safe_load(f.read_text("utf-8"))
        elig = cfg.get("eligibility") or {}
        objectives.append(
            {
                "code": f.stem,
                "label": cfg.get("label", f.stem),
                "include_buckets": elig.get("include_buckets", []),
                "exclude_buckets": elig.get("exclude_buckets", []),
            }
        )

    districts: dict[str, list[str]] = {}
    for row in kitdata.rows("user_profile_district_agg"):
        districts.setdefault(row["city"], []).append(row["district"])

    with_customers = {row["merchant_id"] for row in kitdata.rows("merchant_customer_recency")}
    merchants = [
        {
            "merchant_id": row["merchant_id"],
            "merchant_name": row["merchant_name"],
            "industry": row["industry"],
            "scale": row["scale"],
            "region": row["region"],
            "has_customers": row["merchant_id"] in with_customers,
        }
        for row in kitdata.rows("dim_merchant")
    ]

    return {
        "industries": [
            {"code": code, "label": cfg["label"]} for code, cfg in ind["industries"].items()
        ],
        "scales": list(ind["scales"]),
        "objectives": objectives,
        "districts": {city: sorted(ds) for city, ds in districts.items()},
        "age_groups": age_groups(),
        "merchants": merchants,
        "ui": ui_config(),
    }


def data_tables() -> list[str]:
    """The kit's datasets (Postgres tables kit_<name>); the only data the viewer may read."""
    return kitdata.names()


def read_table(name: str) -> tuple[list[str], list[list[str]]]:
    columns, rows = kitdata.table(name)
    return columns, [[r[c] for c in columns] for r in rows]


def _data_changed() -> None:
    """Caches built on the kit data: benchmark's campaign cache and the form catalog."""
    _bm._cache.clear()
    catalog.cache_clear()


kitdata.on_change(_data_changed)


PROMPT_REFERENCES = (
    "skills/s4_target/SKILL.md",
    "skills/replay/SKILL.md",
    # v3.1 / v3.2: the playbook points the agent at these for wording, monitoring and flow rules.
    "knowledge/ui_copy.yaml",
    "knowledge/monitor.yaml",
    "knowledge/flow.yaml",
)


def system_prompt() -> str:
    """Root SKILL.md (playbook) plus the sub-skills and knowledge files the playbook points to."""
    parts = [(KIT_DIR / "SKILL.md").read_text("utf-8")]
    for sub in PROMPT_REFERENCES:
        body = (RUNTIME_DIR / sub).read_text("utf-8")
        if sub.endswith(".yaml"):
            body = f"```yaml\n{body}\n```"
        parts.append(f"\n\n---\n# Tham chiếu: {sub}\n\n" + body)
    return "".join(parts)
