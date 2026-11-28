from copy import deepcopy

from app import kit, simulation


def sample(budget: int = 10_000_000, days: int = 14) -> dict:
    plan = kit.design_plan(
        {
            "industry": "fnb_restaurant",
            "industry_confirmed": True,
            "scale": "micro",
            "objective": "increase_aov",
            "budget": budget,
            "days": days,
            "aov": 35_000,
            "margin_pct": 0.5,
        }
    )
    return {
        "campaign_id": "CAMP-DRAFT-12345678",
        "scenario": "slow",
        "applied": [],
        "snapshot": {
            "plan_inputs": plan["plan_version_inputs"],
            "option": plan["primary"],
            "secondary": plan["secondary"],
        },
    }


def test_simulation_uses_approved_plan_and_preserves_hour_totals() -> None:
    camp = sample()
    original = deepcopy(camp)
    r = simulation.replay(camp, 7)
    assert r == simulation.replay(camp, 7)
    assert camp == original
    assert r["plan"]["planned_budget"] == 10_000_000
    assert r["duration_days"] == 14
    for d in r["days"]:
        assert sum(d["hour_histogram"]) == d["redeems"]
    other = sample(20_000_000, 21)
    r2 = simulation.replay(other, 7)
    assert r2["duration_days"] == 21
    assert r2["plan"]["planned_budget"] == 20_000_000
    assert r2["forecast_vs_actual"] != r["forecast_vs_actual"]


def test_scenarios_budget_limit_and_pause_preserve_history() -> None:
    camp = sample()
    totals = {}
    for scenario in simulation.SCENARIOS:
        camp["scenario"] = scenario
        r = simulation.replay(camp, 14)
        totals[scenario] = r["forecast_vs_actual"]["redeems_actual"]
        assert sum(d["cost_vnd"] for d in r["days"]) <= 10_000_000
    assert totals["flat"] < totals["slow"] < totals["ontrack"] < totals["fast"]
    before = simulation.replay(camp, 14)
    camp["applied"] = [{"day": 3, "action": "pause"}, {"day": 6, "action": "resume"}]
    after = simulation.replay(camp, 14)
    assert after["days"][:3] == before["days"][:3]
    assert all(d["redeems"] == 0 and d["cost_vnd"] == 0 for d in after["days"][3:6])
    assert after["days"][6]["redeems"] > 0


def test_applied_adjustment_changes_only_future_rows() -> None:
    camp = sample()
    before = simulation.replay(camp, 14)
    camp["applied"] = [{"day": 7, "action": "notify"}]
    after = simulation.replay(camp, 14)
    assert after["days"][:7] == before["days"][:7]
    assert sum(d["redeems"] for d in after["days"][7:]) > sum(
        d["redeems"] for d in before["days"][7:]
    )
