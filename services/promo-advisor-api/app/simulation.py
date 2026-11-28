"""Deterministic, per-draft mock data. Constants mirror the supplied HTML demo.

No real delivery happens here. Work is bounded by days × segments × hours, never audience size.
The vendored replay tool computes all displayed metrics from these aggregate rows.
"""

import json
import random
from copy import deepcopy
from pathlib import Path
from typing import Any

from app import kit

CONFIG = json.loads(Path(__file__).with_suffix(".json").read_text())
SCENARIOS = CONFIG["scenarios"]


def snapshot(payload: dict[str, Any]) -> dict[str, Any] | None:
    if not payload.get("option") or not payload.get("plan_inputs"):
        return None
    return deepcopy(payload)


def parameters(camp: dict[str, Any]) -> dict[str, Any]:
    p = camp["snapshot"]
    pv, v = p["plan_inputs"], p["option"]
    return {
        "industry": pv["industry"],
        "scale": pv["scale"],
        "objective": pv["objective"],
        "aov": pv["aov_vnd"],
        "margin_pct": pv.get("margin_pct", 0.3),
        "budget": pv["budget_vnd"],
        "duration_days": pv["days"],
        "voucher": deepcopy(v),
    }


def allocate(total: int, weights: list[float]) -> list[int]:
    """Largest remainder allocation preserves totals even for small campaigns."""
    shares = [total * w / sum(weights) for w in weights]
    out = [int(v) for v in shares]
    for i in sorted(range(len(out)), key=lambda i: shares[i] - out[i], reverse=True)[
        : total - sum(out)
    ]:
        out[i] += 1
    return out


def generate(camp: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    p, base = camp["snapshot"], parameters(camp)
    opts = [p["option"]] + ([p["secondary"]] if p.get("secondary") else [])
    targets = [p.get("target"), p.get("secondary_target")]
    forecasts = [
        t["expected_redeem"] if t else o["expected_redeems"]
        for o, t in zip(opts, targets, strict=False)
    ]
    costs = [
        t["expected_cost"] if t else o["expected_cost_vnd"]
        for o, t in zip(opts, targets, strict=False)
    ]
    forecast, cost = sum(forecasts), sum(costs)
    stock = sum(o["vc_stock"] for o in opts)
    eff = cost / forecast if forecast else p["option"].get("effective_discount", 0)
    dur = int(base["duration_days"])
    scenario = SCENARIOS[camp.get("scenario", "slow")]
    segments = set(s for t in targets if t for s in t["segments"])
    segments = sorted(segments or CONFIG["segment_shares"])
    shares = [CONFIG["segment_shares"][s] for s in segments]
    rel = scenario.get("relations", CONFIG["relations"])
    avg_rel = sum(w * rel[s] for s, w in zip(segments, shares, strict=True)) / sum(shares)
    weights = [1 / (1 + scenario["decay"] * d) for d in range(dur)]
    first_week = sum(weights[: min(7, dur)]) / sum(weights)
    delivery = round(stock * CONFIG["delivery_share"])
    conversion = (
        scenario["pace"] * forecast * min(7, dur) / dur / max(1, delivery * first_week * avg_rel)
    )
    rng = random.Random(camp["campaign_id"])
    rows = []
    for day, delivered in enumerate(allocate(delivery, weights), 1):
        for seg, dl in zip(segments, allocate(delivered, shares), strict=True):
            rd = min(dl, round(dl * min(0.95, conversion * rel[seg]) * rng.uniform(0.9, 1.1)))
            delivered_hours = allocate(dl, CONFIG["hour_weights"])
            redeemed_hours = allocate(rd, delivered_hours) if dl else [0] * 24
            for hour, (dh, rh) in enumerate(zip(delivered_hours, redeemed_hours, strict=True)):
                rows.append(
                    {
                        "campaign_id": camp["campaign_id"],
                        "day": day,
                        "segment": seg,
                        "hour": hour,
                        "vc_delivery": dh,
                        "vc_redeem": rh,
                        "actual_cost": round(rh * eff),
                        "gmv": round(
                            rh
                            * max(base["aov"], base["voucher"].get("min_spend") or 0)
                            * rng.uniform(1.15, 1.35)
                        ),
                    }
                )
    record = {
        "campaign_id": camp["campaign_id"],
        "duration_days": dur,
        "planned_budget": base["budget"],
        "forecast_redeems": forecast,
        "vc_stock": stock,
        "effective_discount": eff,
        "min_spend": base["voucher"].get("min_spend") or 0,
        "merchant_aov": base["aov"],
        "source": "mock",
    }
    return record, rows


def replay(camp: dict[str, Any], day: int) -> dict[str, Any]:
    record, rows = generate(camp)
    events = sorted(camp.get("applied", []), key=lambda e: e["day"])
    budget, spent = record["planned_budget"], 0
    out = []
    paused = False
    for current_day in range(1, record["duration_days"] + 1):
        active = [e for e in events if e["day"] < current_day]
        for e in (e for e in events if e["day"] == current_day - 1):
            if e["action"] in ("pause", "end"):
                paused = True
            elif e["action"] == "resume":
                paused = False
            if e.get("after"):
                budget = e["after"]["budget_vnd"]
        daily = []
        remainders: dict[int, float] = {}
        for row in (r for r in rows if r["day"] == current_day):
            r = dict(row)
            for event_index, e in enumerate(active):
                action = e["action"]
                fd = fr = fc = fg = 1.0
                if e.get("factors"):
                    fr = e["factors"]["redeem_rate"]
                    fc = e["factors"]["cost_per_redeem"]
                    fg = e["factors"].get("basket", 1)
                elif action == "narrow":
                    if r["segment"] == "never_other":
                        fd = fr = 0
                    elif r["segment"] == "never_vertical":
                        fr = CONFIG["actions"][action]
                elif action in ("cap_daily", "broaden"):
                    fd = fr = CONFIG["actions"][action]
                elif action == "notify":
                    fr = CONFIG["actions"][action]
                old_redeems = r["vc_redeem"]
                r["vc_delivery"] = round(r["vc_delivery"] * fd)
                # Carry fractional redemptions across hourly rows so a 10% lift does not
                # disappear when every individual row contains only 1–4 redemptions.
                scaled = old_redeems * fr + remainders.get(event_index, 0) if old_redeems else 0
                r["vc_redeem"] = min(r["vc_delivery"], max(0, round(scaled)))
                if old_redeems:
                    remainders[event_index] = scaled - round(scaled)
                ratio = r["vc_redeem"] / old_redeems if old_redeems else 0
                r["actual_cost"] = round(r["actual_cost"] * ratio * fc)
                r["gmv"] = round(r["gmv"] * ratio * fg)
            if paused:
                r.update(vc_delivery=0, vc_redeem=0, actual_cost=0, gmv=0)
            daily.append(r)
        daily_cost = sum(r["actual_cost"] for r in daily)
        factor = min(1, max(0, budget - spent) / daily_cost) if daily_cost else 1
        for r in daily:
            if factor < 1:
                old_redeems = r["vc_redeem"]
                r["vc_redeem"] = int(old_redeems * factor)
                ratio = r["vc_redeem"] / old_redeems if old_redeems else 0
                r["vc_delivery"] = int(r["vc_delivery"] * factor)
                r["actual_cost"] = int(r["actual_cost"] * ratio)
                r["gmv"] = int(r["gmv"] * ratio)
            spent += r["actual_cost"]
            out.append(r)
        if current_day == min(day, record["duration_days"]):
            record["planned_budget"] = budget
    return kit.replay_rows(record, out, day)
