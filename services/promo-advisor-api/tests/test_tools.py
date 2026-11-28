from pathlib import Path

import pytest

from app.store import Store
from app.tools import ToolError, ToolRunner, describe_voucher, round_pool

BASE = {
    "industry": "tiệm bánh mì",
    "scale": "micro",
    "objective": "increase_aov",
    "budget": 10_000_000,
    "days": 14,
    "region": "HCM",
    "branch_count": 1,
    "merchant_name": "Tiệm bánh mì A",
}
CONFIRMED = {**BASE, "industry": "fnb_restaurant", "industry_confirmed": True}


@pytest.fixture
def runner(tmp_path: Path) -> ToolRunner:
    store = Store(tmp_path / "t.db")
    return ToolRunner(store, store.create_conversation(), {})


def test_round_pool() -> None:
    assert round_pool(42) == "<100"
    assert round_pool(69_098) == "69.100"
    assert round_pool(None) == "—"


def test_describe_voucher() -> None:
    fixed = {"voucher_type": "fixed_amount", "discount_amount": 6000, "min_spend": 42000}
    pct = {
        "voucher_type": "percent_with_cap",
        "discount_pct": 0.2,
        "cap_amount": 6000,
        "min_spend": 42000,
    }
    assert describe_voucher(fixed) == "Giảm 6.000đ, đơn từ 42.000đ"
    assert describe_voucher(pct) == "Giảm 20% tối đa 6.000đ, đơn từ 42.000đ"


def test_banh_mi_flow_matches_kit_pipeline(runner: ToolRunner) -> None:
    bench = runner.run("get_industry_benchmark", BASE)
    assert bench["industry_resolution"]["status"] == "suggested"
    assert bench["industry_resolution"]["industry"] == "fnb_restaurant"

    v1 = runner.run("design_plan", CONFIRMED)
    assert v1["plan_version"] == 1 and v1["changes_vs_previous"] == []
    runner.run("suggest_target", {"location": "Hồ Chí Minh|Quận 1"})

    v2 = runner.run("design_plan", {**CONFIRMED, "aov": 35_000, "margin_pct": 0.5})
    assert v2["plan_version"] == 2
    assert v2["totals"]["redeems"] == 1532  # same as fixtures/banh_mi_demo/pipeline_out.json
    assert {c["field"] for c in v2["changes_vs_previous"]} >= {
        "AOV",
        "Margin",
        "Độ đầy đủ thông tin",
    }
    assert v2["target_stale"] is True

    with pytest.raises(ToolError, match="suggest_target"):
        runner.run("create_campaign_draft", {"target_set": "recommended"})

    target = runner.run("suggest_target", {})  # reuses the declared location
    assert target["location"]["districts"] == ["Quận 1"]
    rec = target["options"][0]["targeting"]["recommended"]
    assert rec["pool"] > 0 and "user_ids" not in str(target)

    replay = runner.run("fetch_campaign_performance", {"through_day": 7})
    assert replay["forecast_vs_actual"]["delta_pct"] == -31.5
    assert replay["data_origin"] == "mock"
    assert all("hour_histogram" not in d for d in replay["days"])

    draft = runner.run("create_campaign_draft", {"target_set": "recommended"})
    assert draft["status"] == "pending_approval"
    assert "Dữ liệu mô phỏng" in draft["brief_markdown"]
    assert "69.100" in draft["brief_markdown"]


def test_reach_from_target_feeds_design_plan(runner: ToolRunner) -> None:
    runner.run("design_plan", {**CONFIRMED, "aov": 35_000, "margin_pct": 0.5})
    runner.run("suggest_target", {"location": "Hồ Chí Minh|Quận 1"})
    plan = runner.run(
        "design_plan",
        {**CONFIRMED, "aov": 35_000, "margin_pct": 0.5, "use_reach_from_target": True},
    )
    assert "REACH_NOT_EVALUATED" not in {w["code"] for w in plan["warnings"]}


@pytest.mark.parametrize(
    ("name", "args", "message"),
    [
        ("design_plan", {**CONFIRMED, "budget": 0}, "budget"),
        ("design_plan", {**CONFIRMED, "objective": "aware"}, "objective"),
        ("design_plan", {**CONFIRMED, "margin_pct": 50}, "margin_pct"),
        ("suggest_target", {"location": "Hồ Chí Minh|Quận 1"}, "design_plan"),
        ("suggest_target", {"ages": ["18-24"]}, "ages"),
        ("create_campaign_draft", {"target_set": "recommended"}, "design_plan"),
        ("approve_draft", {}, "không tồn tại"),
    ],
)
def test_bad_input_is_a_tool_error(runner: ToolRunner, name: str, args: dict, message: str) -> None:
    with pytest.raises(ToolError, match=message):
        runner.run(name, args)


def test_kit_input_error_is_a_tool_error(runner: ToolRunner) -> None:
    with pytest.raises(ToolError, match="products"):
        runner.run("design_plan", {**CONFIRMED, "objective": "push_new_product"})
