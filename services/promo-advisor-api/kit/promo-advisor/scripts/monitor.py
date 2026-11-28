"""
Tool monitor_campaign (v3.2) - đọc kết quả chương trình đang chạy và trả đề xuất chỉnh.

Input : output của fetch_campaign_performance (scripts/replay.py hoặc cùng schema từ dữ liệu thật)
Output: {"campaign_id", "day", "suggestions": [{key, level, title, why, effect, actions[]}], "auto_actions": []}
Ngưỡng / luật: knowledge/monitor.yaml. Script KHÔNG tự áp dụng; auto_actions chỉ có khi người đã bật auto_pause.

  python scripts/monitor.py --replay r.json [--done narrow,minspend] [--status running] [--out s.json]
  (--done: các hành động đã áp dụng, để không đề xuất lặp lại)
"""
import argparse
import json
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
KNOW = ROOT / "knowledge"
SEG_PLAIN = {"active": "Khách đang mua", "lapsed": "Khách lâu chưa quay lại", "dormant": "Khách lâu lắm không mua",
             "never_vertical": "Người chưa mua, hay mua cùng ngành", "never_other": "Người chưa mua, ngành khác"}


def load_cfg():
    with open(KNOW / "monitor.yaml", encoding="utf-8") as f:
        return yaml.safe_load(f)


def suggest(rp, cfg=None, done=(), status="running"):
    cfg = cfg or load_cfg()
    th, auto, rules = cfg["thresholds"], cfg["automation"], cfg["rules"]
    done = set(done)
    day = rp["through_day"]
    out, auto_actions = [], []

    def add(key, why, actions=None, **fmt):
        r = rules[key]
        acts = [a for a in (actions if actions is not None else r.get("actions", [])) if a not in done or a in ("pause",)]
        out.append({"key": key, "level": r["level"], "title": r["title"].format(day=day, **fmt), "why": why,
                    "effect": r.get("effect", ""), "actions": acts})

    if status != "running":
        return {"campaign_id": rp["campaign_id"], "day": day, "suggestions": [], "auto_actions": []}
    if day < th["min_day"]:
        add("WAITING", f"Trợ lý sẽ đánh giá từ ngày {th['min_day']}.", [])
        return {"campaign_id": rp["campaign_id"], "day": day, "suggestions": out, "auto_actions": []}

    f, s = rp["forecast_vs_actual"], rp["signals"]
    pace = s["pace_vs_plan"] if s["pace_vs_plan"] is not None else 1.0
    used = f["redeems_actual"]
    spent = sum(d["cost_vnd"] for d in rp["days"])
    cpu = spent / used if used else 0
    plan_cpu = rp["plan"]["effective_discount"]
    segs = s["segments"]
    tot = sum(x["delivery"] for x in segs)
    avg = (sum(x["redeems"] for x in segs) / tot) if tot else 0
    weak = [x for x in segs if x["conv_rate"] is not None and x["conv_rate"] < th["seg_low_conv_ratio"] * avg]
    weak_share = (sum(x["delivery"] for x in weak) / tot) if tot else 0

    if auto["auto_pause"] and cpu > auto["auto_pause_cost_ratio"] * plan_cpu:
        add("AUTO_PAUSE", f"~{cpu:,.0f}đ/lượt, ngưỡng {auto['auto_pause_cost_ratio'] * plan_cpu:,.0f}đ.")
        auto_actions.append("pause")
    if pace < th["no_use_ratio"]:
        add("NO_USE", f"Mới {used:,} lượt dùng, kế hoạch đến hôm nay là {f['redeems_forecast']:,}. "
                      "Ưu đãi có thể chưa đủ hấp dẫn hoặc gửi sai người.")
    else:
        if weak and weak_share >= th["weak_min_delivery_share"]:
            why = "; ".join(f"{SEG_PLAIN.get(x['segment'], x['segment'])}: cứ 100 voucher chỉ ~{max(1, round(x['conv_rate'] * 100))} cái được dùng"
                            for x in weak) + f" (trung bình ~{round(avg * 100)}). Nhóm này chiếm {round(weak_share * 100)}% số voucher đã gửi."
            add("WEAK_SEGMENT", why)
        if pace < th["pace_low"]:
            n0 = len(out)
            if s["min_spend_over_aov"] > th["min_spend_ratio_high"]:
                add("MIN_SPEND_HIGH", f"Đơn tối thiểu bằng {s['min_spend_over_aov']:.1f} lần đơn thường của quán, nhiều khách không đạt.")
            if len(out) == n0 and not any(o["key"] == "WEAK_SEGMENT" for o in out):
                add("SLOW", "Chưa thấy nhóm khách nào bất thường.", gap=round((1 - pace) * 100))
    burn = s["budget_burn_vs_prorata"] or 0
    ex = s["projected_exhaustion_day"]
    if burn > th["burn_high"] or (ex and ex < rp["duration_days"]):
        add("BURN_FAST", f"Đã tiêu {round(s['budget_used_pct'])}% ngân sách sau {day}/{rp['duration_days']} ngày"
                         + (f", giữ tốc độ này sẽ hết vào ngày {ex}." if ex else "."))
    elif pace > th["pace_high"]:
        add("GOOD", f"Lượt dùng đạt {round(pace * 100)}% kế hoạch, chi phí mỗi lượt ~{cpu:,.0f}đ.")
    if (s["top_hours_share_of_redeems"] or 0) >= th["top_hours_share"] and pace < th["pace_high"] and "notify" not in done:
        add("PEAK_HOURS", f"3 khung giờ này chiếm {round(s['top_hours_share_of_redeems'] * 100)}% lượt dùng.",
            hours=", ".join(f"{h}h" for h in s["top_hours"]))
    if not out:
        add("ON_TRACK", f"Lượt dùng đạt {round(pace * 100)}% kế hoạch, ngân sách tiêu đúng tiến độ.")
    out = [o for o in out if o["actions"] or o["key"] in ("ON_TRACK", "WAITING")]
    return {"campaign_id": rp["campaign_id"], "day": day, "suggestions": out, "auto_actions": auto_actions}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--replay", required=True, help="output JSON của fetch_campaign_performance")
    ap.add_argument("--done", default="", help="hành động đã áp dụng, phân tách dấu phẩy")
    ap.add_argument("--status", default="running", choices=["running", "paused", "ended"])
    ap.add_argument("--out")
    a = ap.parse_args()
    rp = json.load(open(a.replay, encoding="utf-8"))
    res = suggest(rp, done=[x for x in a.done.split(",") if x], status=a.status)
    txt = json.dumps(res, ensure_ascii=False, indent=2)
    if a.out:
        Path(a.out).write_text(txt, encoding="utf-8")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        print(txt)


if __name__ == "__main__":
    main()
