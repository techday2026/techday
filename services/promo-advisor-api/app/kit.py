"""Thin wrapper over the DA kit in kit/promo-advisor (scripts are kept unmodified).

benchmark / design_plan / replay are imported in-process; s4_target only has a CLI, so it runs as a
subprocess with JSON files, the same way the kit's own run_pipeline.py does.
"""

import csv
import json
import os
import subprocess
import sys
import tempfile
from functools import lru_cache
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


@lru_cache(maxsize=1)
def catalog() -> dict[str, Any]:
    """Choices for the UI form, read from the kit (labels, districts, mock merchants)."""
    import yaml

    knowledge = KIT_DIR / "knowledge"
    data = KIT_DIR / "mock_data" / "output"
    ind = yaml.safe_load((knowledge / "industry_defaults.yaml").read_text("utf-8"))
    objectives = []
    for f in sorted((knowledge / "objectives").glob("*.yaml")):
        cfg = yaml.safe_load(f.read_text("utf-8"))
        objectives.append({"code": f.stem, "label": cfg.get("label", f.stem)})

    districts: dict[str, list[str]] = {}
    with (data / "user_profile_district_agg.csv").open(encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            districts.setdefault(row["city"], []).append(row["district"])

    with (data / "merchant_customer_recency.csv").open(encoding="utf-8") as fh:
        with_customers = {row["merchant_id"] for row in csv.DictReader(fh)}
    with (data / "dim_merchant.csv").open(encoding="utf-8") as fh:
        merchants = [
            {
                "merchant_id": row["merchant_id"],
                "merchant_name": row["merchant_name"],
                "industry": row["industry"],
                "scale": row["scale"],
                "region": row["region"],
                "has_customers": row["merchant_id"] in with_customers,
            }
            for row in csv.DictReader(fh)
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
    }


MOCK_DATA_DIR = KIT_DIR / "mock_data" / "output"


@lru_cache(maxsize=1)
def data_tables() -> dict[str, Path]:
    """The kit's CSV tables (team's mock data) by name; the only files the data viewer may read."""
    return {f.stem: f for f in sorted(MOCK_DATA_DIR.glob("*.csv"))}


@lru_cache(maxsize=16)
def read_table(name: str) -> tuple[list[str], list[list[str]]]:
    with data_tables()[name].open(encoding="utf-8", newline="") as fh:
        reader = csv.reader(fh)
        columns = next(reader, [])
        return columns, [row for row in reader]


def system_prompt() -> str:
    """Root SKILL.md (playbook) plus the two sub-skills the playbook points to."""
    parts = [(KIT_DIR / "SKILL.md").read_text("utf-8")]
    for sub in ("skills/s4_target/SKILL.md", "skills/replay/SKILL.md"):
        parts.append(f"\n\n---\n# Tham chiếu: {sub}\n\n" + (KIT_DIR / sub).read_text("utf-8"))
    return "".join(parts)
