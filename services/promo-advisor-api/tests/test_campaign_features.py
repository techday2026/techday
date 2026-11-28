from copy import deepcopy

import pytest
from fastapi.testclient import TestClient

from app import campaign
from app.main import create_app
from app.tools import ToolError, ToolRunner
from tests.conftest import make_store
from tests.test_simulation import sample


@pytest.fixture
def setup():
    store = make_store()
    client = TestClient(create_app(store=store))
    cid = store.create_conversation("anthropic")
    drafts = []
    for budget, days in [(10_000_000, 14), (20_000_000, 21)]:
        draft = store.create_draft(cid, sample(budget, days)["snapshot"], "demo")
        drafts.append(draft["draft_id"])
    return client, store, cid, drafts


def approve(client, drafts):
    client.post("/api/v1/auth/login", json={"password": "test-password"})
    for d in drafts:
        assert client.post(f"/api/v1/drafts/{d}/approve", json={}).status_code == 200


def test_campaign_settings_auth_validation_persistence_and_isolation(setup) -> None:
    client, store, cid, drafts = setup
    url = f"/api/v1/conversations/{cid}/campaign"
    body = {"draft_id": drafts[0], "day": 7}
    assert client.patch(url, json={**body, "share_transactions": True}).status_code == 401
    approve(client, drafts)
    first = client.get(url, params=body).json()
    assert first["replay"]["plan"]["planned_budget"] == 10_000_000
    assert first["duration_days"] == 14
    for invalid in [
        {"scenario": "unknown"},
        {"share_transactions": "yes"},
        {"week": 1},
        {"week": 1, "revenue_vnd": -1},
        {"revenue_vnd": 1},
        {"day": 100},
    ]:
        assert client.patch(url, json={**body, **invalid}).status_code == 422
    assert client.patch(url, json={**body, "week": 3, "revenue_vnd": 10}).status_code == 409
    changed = client.patch(
        url, json={**body, "share_transactions": True, "week": 1, "revenue_vnd": 50_000_000}
    ).json()
    assert all(level["on"] for level in changed["data_levels"])
    assert changed["settings"]["weekly_revenue"] == {"1": 50_000_000}
    # Read persisted state again, then compare the other draft in the same conversation.
    assert client.get(url, params=body).json()["settings"] == changed["settings"]
    second = client.get(url, params={"draft_id": drafts[1]}).json()
    assert second["settings"]["weekly_revenue"] == {}
    assert second["settings"]["share_transactions"] is False
    assert second["replay"]["plan"]["planned_budget"] == 20_000_000
    assert second["duration_days"] == 21
    assert second["campaign"]["campaign_id"] != first["campaign"]["campaign_id"]
    client.post(url + "/actions", json={**body, "action": "notify"})
    reset = client.patch(url, json={**body, "scenario": "fast"}).json()
    assert reset["day"] == 1 and reset["campaign"]["applied"] == []
    assert reset["settings"]["weekly_revenue"] == {"1": 50_000_000}
    assert reset["settings"]["scenario"] == "fast"
    assert campaign.backfill(store) == 0


def test_percentage_changes_and_simulated_actions(setup) -> None:
    client, store, cid, drafts = setup
    approve(client, drafts)
    state = store.load_conversation(cid)[1]
    c = campaign.get(state, drafts[0])
    c["snapshot"]["option"].update(
        voucher_type="percent_with_cap", discount_pct=0.1, cap_amount=5000, discount_amount=None
    )
    before = campaign.performance(c, 14)
    entry = campaign.act(state, "boost", 7, drafts[0])
    assert c["overrides"]["voucher"]["discount_pct"] == pytest.approx(0.12)
    assert entry["factors"]["cost_per_redeem"] > 1
    after = campaign.performance(c, 14)
    assert after["days"][:7] == before["days"][:7]
    assert after["days"][7:] != before["days"][7:]
    with pytest.raises(campaign.CampaignError, match="không thể chỉnh"):
        campaign.act(state, "pause", 3, drafts[0])


def test_agent_resolves_campaign_id_and_keeps_snapshot_margin(setup) -> None:
    client, store, cid, drafts = setup
    approve(client, drafts)
    state = store.load_conversation(cid)[1]
    first = campaign.get(state, drafts[0])
    first["snapshot"]["plan_inputs"]["margin_pct"] = 0.01
    state["plan"] = {"profile": {"business": {"margin_pct": {"value": 0.99}}}}
    runner = ToolRunner(store, cid, state)
    est = runner.run(
        "estimate_campaign_change",
        {"campaign_id": first["campaign_id"], "through_day": 7, "budget_mul": 1.2},
    )
    assert est["draft_id"] == drafts[0]
    assert est["before"]["budget_vnd"] == 10_000_000
    assert "CHANGE_OVER_MARGIN" in {w["code"] for w in est["warnings"]}
    with pytest.raises(ToolError, match="không cùng chương trình"):
        runner.run("monitor_campaign", {"campaign_id": first["campaign_id"], "draft_id": drafts[1]})
    campaign.act(state, "pause", 7, drafts[0])
    monitored = runner.run("monitor_campaign", {"campaign_id": first["campaign_id"]})
    assert monitored["suggestions"] == []


def test_backfill_uses_each_draft_snapshot_not_latest_plan(setup) -> None:
    client, store, cid, drafts = setup
    approve(client, drafts)
    state = store.load_conversation(cid)[1]
    for c in state["campaigns"].values():
        del c["snapshot"]
        c["campaign_id"] = "REPLAY_BM_01"
    state["plan"] = {"plan_version_inputs": {"budget_vnd": 1}}
    store.save_state(cid, state)
    campaign.backfill(store)
    restored = store.load_conversation(cid)[1]
    assert campaign.get(restored, drafts[0])["snapshot"]["plan_inputs"]["budget_vnd"] == 10_000_000
    assert campaign.get(restored, drafts[1])["snapshot"]["plan_inputs"]["budget_vnd"] == 20_000_000


def test_auto_pause_and_end_on_explicit_day_advance(setup, monkeypatch) -> None:
    client, store, cid, drafts = setup
    approve(client, drafts)
    state = store.load_conversation(cid)[1]
    original = deepcopy(state)
    monkeypatch.setattr(
        campaign.kit,
        "monitor_campaign",
        lambda rp, done, status: {
            "suggestions": [],
            "auto_actions": ["pause"] if rp["through_day"] >= 2 and status == "running" else [],
        },
    )
    v = campaign.update(state, {"draft_id": drafts[0], "day": 10, "advance": True})
    assert v["campaign"]["status"] == "paused"
    assert v["campaign"]["applied"][0]["automatic"] is True
    assert all(d["redeems"] == 0 for d in v["replay"]["days"][2:])
    monkeypatch.setattr(
        campaign.kit, "monitor_campaign", lambda *args: {"suggestions": [], "auto_actions": []}
    )
    ended = campaign.update(original, {"draft_id": drafts[0], "day": 14, "advance": True})
    assert ended["campaign"]["status"] == "ended"
