"""Per-draft simulated campaigns. Human HTTP actions alone change their persistent state.

New campaigns snapshot their approved payload; legacy campaigns are backfilled from their draft.
Simulation applies changes only after the action day; kit scripts calculate replay and estimates.
"""

from typing import Any

from app import kit, simulation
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
    state: dict[str, Any],
    draft_id: str,
    started_at: str | None = None,
    make_current: bool = True,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    camp = {
        "campaign_id": SIMULATED_CAMPAIGN,
        "draft_id": draft_id,
        "status": "running",
        "started_at": started_at or now_iso(),
        "applied": [],
        "overrides": {},
        "scenario": "slow",
        "revenue": {},
    }
    snap = simulation.snapshot(payload or {})
    if snap:
        camp.update(
            snapshot=snap, campaign_id=f"CAMP-{draft_id}", share=bool(snap.get("merchant_id"))
        )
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
        migrated = False
        for d in drafts:
            existing = allc.get(d["draft_id"])
            snap = simulation.snapshot(d.get("payload") or {})
            if existing and not existing.get("snapshot") and snap:
                existing.update(
                    snapshot=snap,
                    campaign_id=f"CAMP-{d['draft_id']}",
                    scenario="slow",
                    revenue={},
                    share=bool(snap.get("merchant_id")),
                )
                state["estimate"] = None
                for entry in existing.get("applied", []):
                    before, after = entry.get("before"), entry.get("after")
                    if before and after and not entry.get("factors"):
                        entry["factors"] = {
                            "redeem_rate": after["daily"] / before["daily"]
                            if before["daily"]
                            else 1,
                            "cost_per_redeem": after["cost_per_redeem_vnd"]
                            / before["cost_per_redeem_vnd"]
                            if before["cost_per_redeem_vnd"]
                            else 1,
                        }
                migrated = True
        if not missing and not migrated and "campaign" not in loaded[1]:
            continue
        latest = max(drafts, key=lambda d: d["decided_at"] or "")
        for d in missing:
            start(
                state, d["draft_id"], d["decided_at"], make_current=False, payload=d.get("payload")
            )
            added += 1
        state.setdefault("campaign_current", latest["draft_id"])
        store.save_state(cid, state)
    return added


# What a new "edit this plan" conversation takes from the one that made the draft: the plan and the
# audience the tools work from. Not the draft or campaign themselves: those stay in their conversation
# (the new one points at them through `source_draft`), and a new draft gets its own code.
FORK_KEYS = (
    "industry_resolution",
    "benchmark",
    "plan",
    "plan_version",
    "target",
    "target_location_input",
    "target_signature",
    "reach_by_option",
    "target_stale",
)


def fork_state(src: dict[str, Any], draft_id: str) -> dict[str, Any]:
    state = {k: src[k] for k in FORK_KEYS if k in src}
    state["plan_changes"] = []
    state["source_draft"] = draft_id
    return state


def applied_actions(state: dict[str, Any], draft_id: str | None = None) -> list[str]:
    return [a["action"] for a in (get(state, draft_id) or {}).get("applied", [])]


def current(
    state: dict[str, Any], campaign_id: str, margin_pct: float | None, draft_id: str | None = None
) -> dict[str, Any]:
    """estimate_change's campaign input, with the changes already applied to this campaign."""
    running = get(state, draft_id) or {}
    if running.get("campaign_id") != campaign_id:
        running = {}
    camp = (
        simulation.parameters(running)
        if running.get("snapshot")
        else kit.running_campaign(campaign_id, margin_pct)
    )
    if margin_pct is not None:
        camp["margin_pct"] = margin_pct
    if running.get("campaign_id") == campaign_id:
        over = running.get("overrides") or {}
        if over.get("budget"):
            camp["budget"] = over["budget"]
        camp["voucher"] = {**camp["voucher"], **(over.get("voucher") or {})}
    return camp


def margin_of(state: dict[str, Any]) -> float | None:
    plan = state.get("plan") or {}
    return ((plan.get("profile") or {}).get("business") or {}).get("margin_pct", {}).get("value")


def _duration(camp: dict[str, Any]) -> int:
    if camp.get("snapshot"):
        return int(camp["snapshot"]["plan_inputs"]["days"])
    return int(kit.replay_campaigns()[camp["campaign_id"]]["duration_days"])


def performance(camp: dict[str, Any], day: int) -> dict[str, Any]:
    if camp.get("snapshot"):
        return simulation.replay(camp, day)
    return kit.fetch_campaign_performance(camp["campaign_id"], day)


def view(state: dict[str, Any], day: int | None, draft_id: str | None = None) -> dict[str, Any]:
    """What the campaign screen shows for simulated day `day` (default: 7, capped at the duration)."""
    camp = get(state, draft_id)
    if not camp:
        raise CampaignError("chưa có chương trình: duyệt bản nháp trước")
    dur = _duration(camp)
    day = min(max(1, day or camp.get("day", DEFAULT_DAY)), dur)
    if camp["status"] == "ended":
        day = dur
    replay = performance(camp, day)
    monitor = kit.monitor_campaign(replay, applied_actions(state, camp["draft_id"]), camp["status"])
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
        "replay": replay,
        "monitor": monitor,
        "projection": projection,
        "overview": {
            "option": {
                **camp["snapshot"]["option"],
                **(camp.get("overrides", {}).get("voucher") or {}),
            }
            if camp.get("snapshot")
            else None,
            "objective": (camp.get("snapshot") or {}).get("plan_inputs", {}).get("objective"),
        },
        "data_levels": data_levels(state, camp),
        "settings": {
            "scenario": camp.get("scenario", "slow"),
            "scenarios": [
                {"code": k, "label": v["label"]} for k, v in simulation.SCENARIOS.items()
            ],
            "share_transactions": bool(camp.get("share"))
            or bool((camp.get("snapshot") or {}).get("merchant_id")),
            "internal_merchant": bool((camp.get("snapshot") or {}).get("merchant_id")),
            "weekly_revenue": camp.get("revenue", {}),
        },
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


def data_levels(state: dict[str, Any], camp: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """The 3 data layers of monitor.yaml and whether this merchant has each (no layer is required)."""
    internal = (
        bool(camp["snapshot"].get("merchant_id"))
        if camp and camp.get("snapshot")
        else ((state.get("plan") or {}).get("profile") or {}).get("mode") == "internal"
    )
    have = {
        "campaign": True,
        "momo_txn": internal or bool((camp or {}).get("share")),
        "total_revenue": bool((camp or {}).get("revenue")),
    }
    return [{**lvl, "on": have.get(lvl["key"], False)} for lvl in kit.ui_config()["data_levels"]]


# Monitor actions that change a number the kit can re-estimate (the factors are monitor.yaml's
# `actions.*.change` notes: budget × 1.3, discount × 1.2, min_spend_factor 0.85).
def _change_for(action: str, camp: dict[str, Any]) -> dict[str, Any] | None:
    v = camp["voucher"]
    if action == "budget_up":
        return {"budget": round(camp["budget"] * 1.3)}
    if action == "boost":
        if v["voucher_type"] == "percent_with_cap":
            return {
                "voucher": {
                    "discount_pct": min(0.7, v["discount_pct"] * 1.2),
                    "cap_amount": round(v["cap_amount"] * 1.2 / 100) * 100,
                }
            }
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
        for k in ("discount_amount", "discount_pct", "cap_amount", "min_spend")
        if estimate["voucher_after"].get(k) is not None
    }
    entry.update(
        before=estimate["before"], after=estimate["after"], warnings=estimate.get("warnings", [])
    )
    entry["factors"] = dict(estimate.get("factors") or {})
    if camp.get("snapshot"):
        aov = camp["snapshot"]["plan_inputs"]["aov_vnd"]
        before = max(aov, estimate["voucher_before"].get("min_spend") or 0)
        after = max(aov, estimate["voucher_after"].get("min_spend") or 0)
        entry["factors"]["basket"] = after / before if before else 1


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
    day = min(max(1, day), _duration(camp))
    if camp["applied"] and day < max(e["day"] for e in camp["applied"]):
        raise CampaignError("không thể chỉnh trước ngày của thay đổi đã áp dụng")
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
        if not est:
            raise CampaignError("chưa có ước tính để áp dụng: nhờ trợ lý ước tính trước")
        # an estimate is for one campaign (older estimates without draft_id: the current one)
        if est.get("draft_id", state.get("campaign_current")) != camp["draft_id"]:
            raise CampaignError(f"ước tính đang mở là của chương trình {est.get('draft_id')}")
        if (
            est.get("campaign_id") != camp["campaign_id"]
            or est.get("through_day") != day
            or est.get("revision", len(camp["applied"])) != len(camp["applied"])
        ):
            raise CampaignError("ước tính đã cũ: nhờ trợ lý ước tính lại tại ngày đang xem")
        entry["label"] = "Áp dụng chỉnh theo ước tính"
        _apply_change(camp, entry, est, est["after"]["budget_vnd"])
        state["estimate"] = None
    elif action in actions:
        if camp["status"] != "running":
            raise CampaignError("chương trình đang tạm dừng: chạy tiếp trước khi chỉnh")
        entry["label"] = actions[action]["label"]
        base = current(
            state,
            camp["campaign_id"],
            None if camp.get("snapshot") else margin_of(state),
            camp["draft_id"],
        )
        change = _change_for(action, base)
        if change:
            replay = performance(camp, day)
            est = kit.estimate_campaign_change(base, replay, change)
            _apply_change(camp, entry, est, change.get("budget", base["budget"]))
    else:
        raise CampaignError(f"hành động không hợp lệ: {action}")

    camp["applied"].append(entry)
    state["estimate"] = None
    return entry


def update(state: dict[str, Any], data: dict[str, Any]) -> dict[str, Any]:
    """Explicit human controls: scenario reset, simulated day, consent and declared revenue."""
    camp = get(state, data.get("draft_id"))
    if not camp:
        raise CampaignError("chưa có chương trình")
    dur = _duration(camp)
    day = min(data["day"], dur)
    if data.get("scenario") is not None:
        if not camp.get("snapshot"):
            raise CampaignError("chương trình cũ chưa có kế hoạch mô phỏng")
        if camp["status"] == "ended":
            raise CampaignError("chương trình đã kết thúc")
        camp.update(scenario=data["scenario"], applied=[], overrides={}, status="running", day=1)
        state["estimate"] = None
        day = 1
    if data.get("share_transactions") is not None:
        camp["share"] = data["share_transactions"]
    if data.get("week") is not None:
        if data["week"] > (dur + 6) // 7:
            raise CampaignError("tuần nằm ngoài thời gian chương trình")
        camp.setdefault("revenue", {})[str(data["week"])] = data["revenue_vnd"]
    if data.get("advance") and camp["status"] != "ended":
        last_day = max(camp.get("day", 1), max((e["day"] for e in camp["applied"]), default=1))
        # Evaluate each newly simulated day so skipping ahead cannot skip an automatic pause.
        for d in range(last_day + 1, day + 1):
            rp = performance(camp, d)
            mon = kit.monitor_campaign(rp, applied_actions(state, camp["draft_id"]), camp["status"])
            if "pause" in mon.get("auto_actions", []) and camp["status"] == "running":
                entry = act(state, "pause", d, camp["draft_id"])
                entry["automatic"] = True
        camp["day"] = max(last_day, day)
        if day == dur and camp["status"] == "running":
            act(state, "end", day, camp["draft_id"])
    return view(state, day, camp["draft_id"])
