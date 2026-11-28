"""
Tool fetch_campaign_performance (DA3) - replay N ngày đầu của một campaign.

Đọc 2 CSV cùng schema với output của 02_sql/04_replay.sql (mock hoặc thật):
  replay_campaigns.csv  1 dòng / campaign: kế hoạch (stock, budget, duration, forecast_redeems, ...)
  replay_daily.csv      campaign_id, day, segment, hour, vc_delivery, vc_redeem, actual_cost, gmv

Output JSON theo schemas/replay_output.schema.json. Chỉ số tổng hợp, không user-level.
Chỉ dùng thư viện chuẩn.

  python scripts/replay.py --campaign-id REPLAY_BM_01 --through-day 7 [--data-dir mock_data/output] [--out r.json]

`signals` + `warnings` là dữ kiện đã tính sẵn để LLM chẩn đoán; script KHÔNG tự kết luận nguyên nhân.
Ngưỡng nằm ở THRESHOLDS bên dưới (DA3 chỉnh), không rải trong code.
"""
import argparse
import csv
import json
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DIR = ROOT / "mock_data" / "output"

THRESHOLDS = {
    "pace_low": 0.85,          # actual / forecast pro-rata < 0.85 -> PACE_BELOW_PLAN
    "pace_high": 1.15,         # > 1.15 -> PACE_ABOVE_PLAN
    "burn_high": 1.15,         # budget_used / pro-rata > 1.15 -> BUDGET_BURNING_FAST
    "seg_low_conv_ratio": 0.5, # conv của segment < 50% conv trung bình -> segment yếu
    "min_delivery_for_conv": 100,
}


def read_csv(p):
    with open(p, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def warn(code, message, impact, fix, workaround=""):
    return {"code": code, "message": message, "impact": impact, "fix": fix, "workaround": workaround}


def run(campaign_id, through_day, data_dir):
    data_dir = Path(data_dir)
    camps = {c["campaign_id"]: c for c in read_csv(data_dir / "replay_campaigns.csv")}
    if campaign_id not in camps:
        raise SystemExit(f"campaign_id không có trong replay_campaigns.csv: {campaign_id} (có: {', '.join(camps)})")
    c = camps[campaign_id]
    duration = int(c["duration_days"])
    budget = float(c["planned_budget"])
    forecast_total = float(c["forecast_redeems"])
    through_day = max(1, min(through_day, duration))

    rows = [r for r in read_csv(data_dir / "replay_daily.csv")
            if r["campaign_id"] == campaign_id and int(r["day"]) <= through_day]
    by_day = defaultdict(lambda: {"redeems": 0, "delivery": 0, "cost": 0.0, "gmv": 0.0,
                                  "seg": defaultdict(lambda: [0, 0]), "hour": [0] * 24})
    seg_tot = defaultdict(lambda: [0, 0])       # segment -> [delivery, redeem] cả kỳ replay
    hour_tot = [0] * 24
    for r in rows:
        d = by_day[int(r["day"])]
        dl, rd = int(r["vc_delivery"]), int(r["vc_redeem"])
        d["redeems"] += rd
        d["delivery"] += dl
        d["cost"] += float(r["actual_cost"])
        d["gmv"] += float(r["gmv"])
        d["seg"][r["segment"]][0] += dl
        d["seg"][r["segment"]][1] += rd
        d["hour"][int(r["hour"])] += rd
        seg_tot[r["segment"]][0] += dl
        seg_tot[r["segment"]][1] += rd
        hour_tot[int(r["hour"])] += rd

    days, cum_cost, cum_red = [], 0.0, 0
    for day in range(1, through_day + 1):
        d = by_day[day]
        cum_cost += d["cost"]
        cum_red += d["redeems"]
        days.append({
            "day": day, "redeems": d["redeems"], "cost_vnd": int(d["cost"]), "gmv_vnd": int(d["gmv"]),
            "budget_used_pct": round(100 * cum_cost / budget, 1),
            "by_segment": [{"segment": s, "delivery": v[0], "redeems": v[1],
                            "conv_rate": round(v[1] / v[0], 4) if v[0] >= 1 else None}
                           for s, v in sorted(d["seg"].items())],
            "hour_histogram": d["hour"],
        })

    # forecast pro-rata tuyến tính theo số ngày (giả định đơn giản, ghi rõ trong output)
    forecast_to_date = forecast_total * through_day / duration
    pace = cum_red / forecast_to_date if forecast_to_date else None
    pro_rata_budget = budget * through_day / duration
    burn = cum_cost / pro_rata_budget if pro_rata_budget else None

    tot_del = sum(v[0] for v in seg_tot.values())
    avg_conv = (sum(v[1] for v in seg_tot.values()) / tot_del) if tot_del else None
    seg_summary = []
    for s, (dl, rd) in sorted(seg_tot.items(), key=lambda kv: -kv[1][1]):
        conv = rd / dl if dl >= THRESHOLDS["min_delivery_for_conv"] else None
        seg_summary.append({"segment": s, "delivery": dl, "redeems": rd,
                            "share_of_redeems": round(rd / cum_red, 3) if cum_red else None,
                            "conv_rate": round(conv, 4) if conv is not None else None})
    top_hours = sorted(range(24), key=lambda h: -hour_tot[h])[:3]
    peak_share = round(sum(hour_tot[h] for h in top_hours) / cum_red, 3) if cum_red else None

    # ngày cạn budget nếu giữ tốc độ 3 ngày gần nhất
    exhaust = None
    recent = [x["cost_vnd"] for x in days[-3:]]
    if recent and sum(recent) > 0 and through_day < duration:
        avg = sum(recent) / len(recent)
        left = budget - cum_cost
        exhaust = through_day + (int(left // avg) + 1 if left > 0 else 0)
        exhaust = exhaust if exhaust <= duration else None

    warnings = [warn("REPLAY_MOCK", "Replay đang đọc dữ liệu mock" if c["source"] == "mock" else "",
                     "Số không phản ánh campaign thật", "Chạy 04_replay.sql và thay replay_*.csv", "")] \
        if c["source"] == "mock" else []
    if pace is not None and pace < THRESHOLDS["pace_low"]:
        warnings.append(warn("PACE_BELOW_PLAN", f"Redeem lũy kế bằng {pace:.0%} so với kế hoạch pro-rata",
                             "Không đạt forecast, ROI thấp hơn dự kiến", "Xem segment yếu và min spend / AOV",
                             "Giữ nguyên và theo dõi thêm 1-2 ngày"))
    if pace is not None and pace > THRESHOLDS["pace_high"]:
        warnings.append(warn("PACE_ABOVE_PLAN", f"Redeem lũy kế bằng {pace:.0%} so với kế hoạch",
                             "Có thể cạn budget sớm", "Giảm stock hoặc tăng min spend", ""))
    if burn is not None and burn > THRESHOLDS["burn_high"]:
        warnings.append(warn("BUDGET_BURNING_FAST", f"Đã dùng {burn:.0%} budget pro-rata",
                             "Cạn budget trước hết kỳ", "Giới hạn stock/ngày", ""))
    if avg_conv:
        for s in seg_summary:
            if s["conv_rate"] is not None and s["conv_rate"] < THRESHOLDS["seg_low_conv_ratio"] * avg_conv:
                warnings.append(warn("SEGMENT_LOW_CONVERSION",
                                     f"Segment {s['segment']} chuyển đổi {s['conv_rate']:.1%} (TB {avg_conv:.1%})",
                                     "Phát voucher cho segment này tốn delivery nhưng ít redeem",
                                     "Thu hẹp tệp (phương án narrow/recommended của suggest_target)", ""))

    return {
        "campaign_id": campaign_id,
        "through_day": through_day,
        "duration_days": duration,
        "plan": {"vc_stock": int(c["vc_stock"]), "planned_budget": budget, "forecast_redeems_total": int(forecast_total),
                 "effective_discount": float(c["effective_discount"]), "min_spend": float(c["min_spend"]),
                 "merchant_aov": float(c["merchant_aov"])},
        "days": days,
        "forecast_vs_actual": {
            "redeems_forecast": round(forecast_to_date),
            "redeems_actual": cum_red,
            "delta_pct": round(100 * (cum_red / forecast_to_date - 1), 1) if forecast_to_date else None,
            "method": "forecast_total x through_day / duration_days (tuyến tính, giả định đơn giản)"},
        "signals": {
            "pace_vs_plan": round(pace, 3) if pace is not None else None,
            "budget_used_pct": round(100 * cum_cost / budget, 1),
            "budget_burn_vs_prorata": round(burn, 3) if burn is not None else None,
            "projected_exhaustion_day": exhaust,
            "min_spend_over_aov": round(float(c["min_spend"]) / float(c["merchant_aov"]), 2),
            "segments": seg_summary,
            "top_hours": top_hours,
            "top_hours_share_of_redeems": peak_share},
        "warnings": warnings,
        "source": "replay" if c["source"] in ("mock", "real") else c["source"],
        "data_origin": c["source"],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--campaign-id", required=True)
    ap.add_argument("--through-day", type=int, required=True)
    ap.add_argument("--data-dir", default=str(DEFAULT_DIR))
    ap.add_argument("--out")
    a = ap.parse_args()
    out = run(a.campaign_id, a.through_day, a.data_dir)
    txt = json.dumps(out, ensure_ascii=False, indent=2)
    if a.out:
        Path(a.out).write_text(txt, encoding="utf-8")
        print(f"ghi {a.out}")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        print(txt)


if __name__ == "__main__":
    main()
