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


def test_catalog_endpoint_lists_kit_choices(monkeypatch) -> None:
    from fastapi.testclient import TestClient

    from app import auth
    from app.main import create_app

    monkeypatch.setattr(auth, "FAILED_LOGIN_DELAY_SECONDS", 0)
    client = TestClient(create_app())
    assert client.get("/api/v1/catalog").status_code == 401
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    body = client.get("/api/v1/catalog").json()
    assert {i["code"] for i in body["industries"]} >= {"fnb_restaurant", "fnb_cafe_tea"}
    assert len(body["objectives"]) == 6
    assert "Quận 1" in body["districts"]["Hồ Chí Minh"]
    assert body["age_groups"] and body["merchants"][0]["merchant_id"].startswith("M")


def test_merchant_id_runs_internal_mode(tmp_path) -> None:
    from app.store import Store
    from app.tools import ToolRunner

    store = Store(tmp_path / "t.db")
    cid = store.create_conversation()
    runner = ToolRunner(store, cid, {})
    out = runner.run(
        "get_industry_benchmark",
        {
            "merchant_id": "M00003",
            "industry": "overall",
            "scale": "small",
            "objective": "winback",
            "budget": 20_000_000,
            "days": 21,
        },
    )
    assert out["profile"]["mode"] == "internal"
    assert out["profile"]["merchant"]["merchant_name"]["source"] == "data"


def test_product_requires_price(tmp_path) -> None:
    from app.store import Store
    from app.tools import ToolError, ToolRunner

    store = Store(tmp_path / "t.db")
    runner = ToolRunner(store, store.create_conversation(), {})
    with pytest.raises(ToolError, match="product_price"):
        runner.run(
            "design_plan",
            {
                "industry": "fnb_restaurant",
                "industry_confirmed": True,
                "scale": "micro",
                "objective": "push_new_product",
                "budget": 10_000_000,
                "products": [{"product_name": "Bánh mì gà"}],
            },
        )


def test_data_viewer_reads_only_kit_tables(monkeypatch) -> None:
    from fastapi.testclient import TestClient

    from app import auth
    from app.main import create_app

    monkeypatch.setattr(auth, "FAILED_LOGIN_DELAY_SECONDS", 0)
    client = TestClient(create_app())
    assert client.get("/api/v1/data").status_code == 401
    client.post("/api/v1/auth/login", json={"password": "test-password"})

    info = client.get("/api/v1/data").json()
    counts = {t["name"]: t["rows"] for t in info["tables"]}
    assert info["source"] == "team_csv"
    assert counts["dim_merchant"] == 400 and counts["campaign_history"] == 3000

    page = client.get("/api/v1/data/dim_merchant", params={"q": "M00003"}).json()
    assert page["matched"] == 1 and page["total"] == 400
    assert page["rows"][0][page["columns"].index("merchant_id")] == "M00003"
    assert len(client.get("/api/v1/data/campaign_history").json()["rows"]) == 200

    csv_res = client.get("/api/v1/data/dim_merchant/csv")
    assert csv_res.headers["content-type"].startswith("text/csv")
    assert csv_res.text.startswith("merchant_id,")
    for bad in ("../../app/main", "nope", "..%2F..%2Fpyproject"):
        assert client.get(f"/api/v1/data/{bad}").status_code == 404
    assert client.get("/api/v1/data/dim_merchant", params={"limit": 0}).status_code == 422


def test_warnings_get_plain_wording_and_brief_lists_audience(runner: ToolRunner) -> None:
    runner.run("design_plan", CONFIRMED)
    target = runner.run("suggest_target", {"location": "Hồ Chí Minh|Quận 1", "gender": "female"})
    codes = {w["code"]: w for w in target["warnings"]}
    assert codes["MOCK_SOURCE"]["plain"].startswith("Số người là số tổng hợp")
    assert all(w["plain"] for w in target["warnings"])

    draft = runner.run("create_campaign_draft", {"target_set": "recommended"})
    brief = draft["brief_markdown"]
    for label in (
        "Khu vực",
        "Độ tuổi",
        "Giới tính",
        "Nhóm khách",
        "Thói quen mua",
        "Chỉ người gần quán",
    ):
        assert f"| {label} |" in brief
    assert "| Giới tính | Nữ |" in brief
    assert "**Tóm tắt:**" in brief
    assert "MOCK_SOURCE" not in brief


def test_preview_target_does_not_touch_state(runner: ToolRunner) -> None:
    with pytest.raises(ToolError):
        runner.preview_target({})
    runner.run("design_plan", CONFIRMED)
    runner.run("suggest_target", {"location": "Hồ Chí Minh|Quận 1"})
    before = runner.state["target"]
    out = runner.preview_target({"location": "Hồ Chí Minh|Quận 1", "gender": "male"})
    assert set(out["sets"]) == {"narrow", "recommended", "broad"}
    assert out["sets"]["broad"]["pool"] <= before["options"][0]["targeting"]["broad"]["pool"]
    assert runner.state["target"] is before
    with pytest.raises(ToolError):
        runner.preview_target({"gender": "other"})
