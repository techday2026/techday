"""Thin wrapper over the DA kit in kit/promo-advisor (scripts are kept unmodified).

benchmark / design_plan / replay are imported in-process; s4_target only has a CLI, so it runs as a
subprocess with JSON files, the same way the kit's own run_pipeline.py does.
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

KIT_DIR = Path(__file__).resolve().parents[1] / "kit" / "promo-advisor"
SCRIPTS = KIT_DIR / "scripts"
S4_TIMEOUT_SECONDS = 30

if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import benchmark as _bm  # noqa: E402
import design_plan as _dp  # noqa: E402
import replay as _replay  # noqa: E402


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
) -> dict[str, Any]:
    options = [plan["primary"]] + ([plan["secondary"]] if plan.get("secondary") else [])
    s3 = {"objective": plan["plan_version_inputs"]["objective"], "options": options}
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        (tmp / "s1.json").write_text(json.dumps(plan["profile"], ensure_ascii=False), "utf-8")
        (tmp / "s3.json").write_text(json.dumps(s3, ensure_ascii=False), "utf-8")
        cmd = [
            sys.executable,
            str(SCRIPTS / "s4_target.py"),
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
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=S4_TIMEOUT_SECONDS,
                cwd=KIT_DIR,
                env={**os.environ, "PYTHONIOENCODING": "utf-8"},
            )
        except subprocess.TimeoutExpired:
            raise KitError("suggest_target quá thời gian") from None
        if proc.returncode != 0:
            lines = [ln for ln in proc.stderr.strip().splitlines() if ln.strip()]
            raise KitError(lines[-1] if lines else f"s4_target exit {proc.returncode}")
        return json.loads((tmp / "s4.json").read_text("utf-8"))


def fetch_campaign_performance(campaign_id: str, through_day: int) -> dict[str, Any]:
    return _guard(_replay.run, campaign_id, through_day, _replay.DEFAULT_DIR)


def age_groups() -> list[str]:
    import yaml

    cfg = yaml.safe_load((KIT_DIR / "knowledge" / "target.yaml").read_text("utf-8"))
    return list(cfg["demographic_share"]["age_group"])


def system_prompt() -> str:
    """Root SKILL.md (playbook) plus the two sub-skills the playbook points to."""
    parts = [(KIT_DIR / "SKILL.md").read_text("utf-8")]
    for sub in ("skills/s4_target/SKILL.md", "skills/replay/SKILL.md"):
        parts.append(f"\n\n---\n# Tham chiếu: {sub}\n\n" + (KIT_DIR / sub).read_text("utf-8"))
    return "".join(parts)
