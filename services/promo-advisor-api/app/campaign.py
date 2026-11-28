"""Running campaign (kit v3.2): monitor, adjust and end a campaign after its draft is approved.

The app has no real voucher API: an approved draft starts the kit's simulated campaign (replay mock
REPLAY_BM_01), and "applying" a change records it in the conversation state. Every approved draft is
its own campaign (`state["campaigns"][draft_id]`); the latest approved one is the conversation's current
campaign (`state["campaign_current"]`), the one the agent's monitor / estimate tools work on.
Only the human-only HTTP endpoints in app/main.py change that state; agent tools only read it.

Changes that the kit can estimate (budget, discount, min spend) are re-estimated with
scripts/estimate_change.py on top of earlier changes, so "Đã chỉnh" shows the new projection.
"""

from typing import Any

from app import kit
from app.store import now_iso

SIMULATED_CAMPAIGN = "REPLAY_BM_01"
DEFAULT_DAY = 7
STATUSES = ("running", "paused", "ended")


class CampaignError(Exception):
    """Rejected campaign action; the message is safe to show the user."""


def campaigns(state: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """All campaigns of the conversation by draft id (moves a pre-list single `campaign` in place)."""
    legacy = state.pop("campaign", None)
    allc = state.setdefault("campaigns", {})
    if legacy and legacy["draft_id"] not in allc:
        allc[legacy["draft_id"]] = legacy
        state.setdefault("campaign_current", legacy["draft_id"])
    return allc


def get(state: dict[str, Any], draft_id: str | None = None) -> dict[str, Any] | None:
    """The campaign of `draft_id`, or the conversation's current one."""
    allc = campaigns(state)
    return allc.get(draft_id or state.get("campaign_current") or "")


def start(
    state: dict[str, Any], draft_id: str, started_at: str | None = None, make_current: bool = True
) -> dict[str, Any]:
    camp = {
        "campaign_id": SIMULATED_CAMPAIGN,
        "draft_id": draft_id,
        "status": "running",
        "started_at": started_at or now_iso(),
        "applied": [],
        "overrides": {},
    }
    campaigns(state)[draft_id] = camp
    if make_current:
        state["campaign_current"] = draft_id
    return camp


def backfill(store: Any) -> int:
    """Gives every approved draft a campaign (drafts approved before campaigns existed). Idempotent."""
    added = 0
    by_conv: dict[str, list[dict[str, Any]]] = {}
    for d in store.approved_drafts():
        by_conv.setdefault(d["conversation_id"], []).append(d)
    for cid, drafts in by_conv.items():
        loaded = store.load_conversation(cid)
        if loaded is None:  # conversation deleted; its drafts stay but have no state to run in
            continue
        state = loaded[1]
        allc = campaigns(state)
        missing = [d for d in drafts if d["draft_id"] not in allc]
        if not missing and "campaign" not in loaded[1]:
            continue
        latest = max(drafts, key=lambda d: d["decided_at"] or "")
        for d in missing:
            start(state, d["draft_id"], d["decided_at"], make_current=False)
            added += 1
        state.setdefault("campaign_current", latest["draft_id"])
        store.save_state(cid, state)
    return added


def applied_actions(state: dict[str, Any], draft_id: str | None = None) -> list[str]:
    return [a["action"] for a in (get(state, draft_id) or {}).get("applied", [])]


def current(
    state: dict[str, Any], campaign_id: str, margin_pct: float | None, draft_id: str | None = None
) -> dict[str, Any]:
    """estimate_change's campaign input, with the changes already applied to this campaign."""
    camp = kit.running_campaign(campaign_id, margin_pct)
    running = get(state, draft_id) or {}
    if running.get("campaign_id") == campaign_id:
        over = running.get("overrides") or {}
        if over.get("budget"):
            camp["budget"] = over["budget"]
        camp["voucher"] = {**camp["voucher"], **(over.get("voucher") or {})}
    return camp


def margin_of(state: dict[str, Any]) -> float | None:
    plan = state.get("plan") or {}
    return ((plan.get("profile") or {}).get("business") or {}).get("margin_pct", {}).get("value")


def _duration(campaign_id: str) -> int:
    return int(kit.replay_campaigns()[campaign_id]["duration_days"])


def view(state: dict[str, Any], day: int | None, draft_id: str | None = None) -> dict[str, Any]:
    """What the campaign screen shows for simulated day `day` (default: 7, capped at the duration)."""
    camp = get(state, draft_id)
    if not camp:
        raise CampaignError("chưa có chương trình: duyệt bản nháp trước")
    dur = _duration(camp["campaign_id"])
    day = min(max(1, day or DEFAULT_DAY), dur)
    if camp["status"] == "ended":
        day = dur
    replay = kit.fetch_campaign_performance(camp["campaign_id"], day)
    monitor = kit.monitor_campaign(replay, applied_actions(state, camp["draft_id"]), camp["status"])
    days = [{k: v for k, v in d.items() if k != "hour_histogram"} for d in replay["days"]]
    projection = next(
        (a["after"] for a in reversed(camp["applied"]) if a.get("after")),
        None,
    )
    return {
        "campaign": public(camp),
        # Only the current campaign is adjusted through the agent (its estimate tool works on it).
        "is_current": camp["draft_id"] == state.get("campaign_current"),
        "day": day,
        "duration_days": dur,
        "replay": {**replay, "days": days},
        "monitor": monitor,
        "projection": projection,
        "data_levels": data_levels(state),
    }


def public(camp: dict[str, Any] | None) -> dict[str, Any] | None:
    if not camp:
        return None
    out = {k: camp[k] for k in ("campaign_id", "draft_id", "status", "applied")}
    out["started_at"] = camp.get("started_at")
    return out


def summary(draft: dict[str, Any], conversation: dict[str, Any] | None) -> dict[str, Any]:
    """One row of the list: a draft, what it offers and where it stands. An approved draft is a
    campaign (running / paused / ended); others keep their draft status (pending_approval / rejected)."""
    state = conversation["state"] if conversation else {}
    approved = draft.get("draft_status", "approved") == "approved"
    camp = get(state, draft["draft_id"]) if conversation and approved else None
    payload = draft.get("payload") or {}
    pv = payload.get("plan_inputs") or {}
    plan = state.get("plan") or {}
    merchant = (plan.get("profile") or {}).get("merchant") or {}
    name_field = merchant.get("merchant_name")
    name = name_field.get("value") if isinstance(name_field, dict) else None
    applied = (camp or {}).get("applied", [])
    last = next((a for a in reversed(applied) if a.get("after")), None)
    return {
        "conversation_id": draft["conversation_id"],
        "title": conversation["title"] if conversation else "Phiên đã xoá",
        "merchant_name": name,
        "campaign_id": (camp or {}).get("campaign_id", SIMULATED_CAMPAIGN),
        "draft_id": draft["draft_id"],
        # Not approved: its draft status. Approved but its conversation was deleted: nothing left to run.
        "status": camp["status"] if camp else ("ended" if approved else draft["draft_status"]),
        "kind": "campaign" if approved else "draft",
        "created_at": draft.get("created_at"),
        "available": camp is not None,
        "is_current": camp is not None and state.get("campaign_current") == draft["draft_id"],
        "started_at": (camp or {}).get("started_at")
        or (draft.get("decided_at") if approved else None),
        "updated_at": conversation["updated_at"] if conversation else draft.get("decided_at"),
        "applied_count": len(applied),
        "objective": pv.get("objective"),
        "budget_vnd": (last or {}).get("after", {}).get("budget_vnd") or pv.get("budget_vnd"),
        "days": pv.get("days"),
        "primary": payload.get("option"),
    }


def data_levels(state: dict[str, Any]) -> list[dict[str, Any]]:
    """The 3 data layers of monitor.yaml and whether this merchant has each (no layer is required)."""
    internal = ((state.get("plan") or {}).get("profile") or {}).get("mode") == "internal"
    have = {"campaign": True, "momo_txn": internal, "total_revenue": False}
    return [{**lvl, "on": have.get(lvl["key"], False)} for lvl in kit.ui_config()["data_levels"]]


# Monitor actions that change a number the kit can re-estimate (the factors are monitor.yaml's
# `actions.*.change` notes: budget × 1.3, discount × 1.2, min_spend_factor 0.85).
def _change_for(action: str, camp: dict[str, Any]) -> dict[str, Any] | None:
    v = camp["voucher"]
    if action == "budget_up":
        return {"budget": round(camp["budget"] * 1.3)}
    if action == "boost":
        return {"voucher": {"discount_amount": round(v["discount_amount"] * 1.2 / 100) * 100}}
    if action == "minspend":
        return {"voucher": {"min_spend": round(v["min_spend"] * 0.85 / 1000) * 1000}}
    return None


def _apply_change(
    camp: dict[str, Any], entry: dict[str, Any], estimate: dict[str, Any], budget: float
) -> None:
    over = camp["overrides"]
    over["budget"] = budget
    over["voucher"] = {
        k: estimate["voucher_after"][k]
        for k in ("discount_amount", "min_spend")
        if estimate["voucher_after"].get(k) is not None
    }
    entry.update(
        before=estimate["before"], after=estimate["after"], warnings=estimate.get("warnings", [])
    )


def act(
    state: dict[str, Any], action: str, day: int, draft_id: str | None = None
) -> dict[str, Any]:
    """Human-applied action. Returns the history entry it recorded."""
    camp = get(state, draft_id)
    if not camp:
        raise CampaignError("chưa có chương trình: duyệt bản nháp trước")
    if camp["status"] == "ended":
        raise CampaignError("chương trình đã kết thúc")
    actions = kit.ui_config()["actions"]
    day = min(max(1, day), _duration(camp["campaign_id"]))
    entry: dict[str, Any] = {"day": day, "action": action}

    if action == "end":
        camp["status"] = "ended"
        entry["label"] = "Kết thúc chương trình"
    elif action == "pause":
        if camp["status"] != "running":
            raise CampaignError("chương trình không đang chạy")
        camp["status"] = "paused"
        entry["label"] = actions["pause"]["label"]
    elif action == "resume":
        if camp["status"] != "paused":
            raise CampaignError("chương trình không tạm dừng")
        camp["status"] = "running"
        entry["label"] = actions["resume"]["label"]
    elif action == "apply_estimate":
        est = state.get("estimate")
        if camp["draft_id"] != state.get("campaign_current"):
            raise CampaignError(
                "ước tính của trợ lý chỉ áp dụng cho chương trình mới nhất của phiên"
            )
        if not est or est.get("campaign_id") != camp["campaign_id"]:
            raise CampaignError("chưa có ước tính để áp dụng: nhờ trợ lý ước tính trước")
        entry["label"] = "Áp dụng chỉnh theo ước tính"
        _apply_change(camp, entry, est, est["after"]["budget_vnd"])
        state["estimate"] = None
    elif action in actions:
        if camp["status"] != "running":
            raise CampaignError("chương trình đang tạm dừng: chạy tiếp trước khi chỉnh")
        entry["label"] = actions[action]["label"]
        base = current(state, camp["campaign_id"], margin_of(state), camp["draft_id"])
        change = _change_for(action, base)
        if change:
            replay = kit.fetch_campaign_performance(camp["campaign_id"], day)
            est = kit.estimate_campaign_change(base, replay, change)
            _apply_change(camp, entry, est, change.get("budget", base["budget"]))
    else:
        raise CampaignError(f"hành động không hợp lệ: {action}")

    camp["applied"].append(entry)
    return entry
