"""
Tool estimate_campaign_change (v3.2) - ước tính lại chương trình ĐANG CHẠY khi người dùng muốn chỉnh
(ngân sách, mức giảm, đơn tối thiểu). Không tự áp dụng: trả "trước / sau" để người quyết.

Cách ước tính (giống ui/ui_reference.html):
  1. Tốc độ hiện tại = trung bình lượt dùng 3 ngày gần nhất (từ fetch_campaign_performance).
  2. Hệ số đổi tỉ lệ dùng fr = expected_rr(ưu đãi mới) / expected_rr(ưu đãi hiện tại), cùng hàm benchmark.expected_rr
     mà design_plan dùng (so trong dải thiết kế của peer group cùng ngành / quy mô / mục tiêu).
  3. Chi phí mỗi lượt mới = chi phí mỗi lượt thực tế × (giảm thực tế mới / giảm thực tế cũ).
  4. Phần còn lại của kỳ = min(tốc độ × số ngày còn lại, ngân sách còn lại / chi phí mỗi lượt).
Kiểm guardrail của common.yaml (giảm ≤ 80% tiền lời/đơn, đơn tối thiểu ≤ 1,6 × AOV).

  python scripts/estimate_change.py --campaign c.json --replay r.json --change ch.json [--out e.json]
  c.json : {"industry","scale","objective","aov","margin_pct","budget","duration_days",
            "voucher":{"voucher_type","voucher_scope","discount_amount","discount_pct","cap_amount","min_spend"}}
  ch.json: {"budget_mul": 1.1} | {"budget": 12000000} | {"voucher": {"discount_amount": 7000}} | {"voucher":{"min_spend":38000}} ...
"""
import argparse
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import benchmark as bm  # noqa: E402


def eff_of(v, aov):
    basket = v.get("product_price") or aov if v.get("voucher_scope") == "product" else max(aov, v.get("min_spend") or 0)
    eff = v["discount_amount"] if v["voucher_type"] == "fixed_amount" else min(v["discount_pct"] * basket, v["cap_amount"])
    return eff, basket


def rr_bench(camp, v, k, data_dir):
    scope = v.get("voucher_scope") or "bill"
    peers = bm.peer_group(bm.load_campaigns(data_dir), camp["industry"], camp["scale"], camp["objective"], scope, k)
    eff, basket = eff_of(v, camp["aov"])
    ms_ratio = (v.get("min_spend") or 0) / camp["aov"] if scope == "bill" and camp["aov"] else 0.0
    rr, n, label = bm.expected_rr(peers, eff / basket, ms_ratio, k)
    return {"rr": min(max(rr or 0.005, 0.005), 0.95), "n": n, "basis": label, "eff": eff, "basket": basket}


def estimate(camp, rp, change, data_dir=bm.DEFAULT_DATA):
    k = bm.Knowledge()
    gr = k.common["guardrails"]
    day, dur = rp["through_day"], camp["duration_days"]
    rem_days = max(0, dur - day)
    used = rp["forecast_vs_actual"]["redeems_actual"]
    spent = sum(d["cost_vnd"] for d in rp["days"])
    recent = rp["days"][-3:]
    daily_now = sum(d["redeems"] for d in recent) / len(recent) if recent else 0.0
    cpu_now = spent / used if used else rp["plan"]["effective_discount"]

    def proj(daily, cpu, budget):
        left = max(0.0, budget - spent)
        by_days, by_budget = daily * rem_days, (left / cpu if cpu else 0)
        rem = min(by_days, by_budget)
        ex = day + math.ceil(left / (daily * cpu)) if daily * cpu > 0 and by_budget < by_days else None
        return {"daily": round(daily, 1), "total_redeems": round(used + rem), "total_cost_vnd": round(spent + rem * cpu),
                "cost_per_redeem_vnd": round(cpu), "budget_vnd": round(budget), "budget_exhausted_day": ex}

    budget = camp["budget"]
    before = proj(daily_now, cpu_now, budget)
    v_cur = dict(camp["voucher"])
    v_new = {**v_cur, **(change.get("voucher") or {})}
    b_cur, b_new = rr_bench(camp, v_cur, k, data_dir), rr_bench(camp, v_new, k, data_dir)
    fr = b_new["rr"] / b_cur["rr"]
    eff_ratio = b_new["eff"] / b_cur["eff"] if b_cur["eff"] else 1.0
    new_budget = change.get("budget") or budget * (change.get("budget_mul") or 1.0)
    after = proj(daily_now * fr, cpu_now * eff_ratio, new_budget)

    warnings = []
    margin = camp.get("margin_pct") or 0.3
    if b_new["eff"] > gr["max_effective_discount_vs_margin"] * margin * b_new["basket"]:
        warnings.append({"code": "CHANGE_OVER_MARGIN",
                         "message": f"Mức giảm vượt {round(gr['max_effective_discount_vs_margin'] * 100)}% tiền lời mỗi đơn (lời ~{round(margin * 100)}%): dễ lỗ"})
    if v_new.get("voucher_scope", "bill") == "bill" and (v_new.get("min_spend") or 0) > gr["min_spend_max_ratio_to_aov"] * camp["aov"]:
        warnings.append({"code": "CHANGE_MIN_SPEND_HIGH", "message": "Đơn tối thiểu cao hơn 1,6 lần đơn thường: rất ít khách đạt"})
    if new_budget > budget and not before["budget_exhausted_day"] and not change.get("voucher"):
        warnings.append({"code": "BUDGET_NOT_BINDING",
                         "message": f"Ngân sách hiện chưa phải giới hạn: dự kiến chỉ tiêu ~{round(before['total_cost_vnd'] / budget * 100)}% "
                                    "đến hết kỳ, nên thêm ngân sách không làm tăng lượt dùng. Muốn nhiều lượt dùng hơn: "
                                    "tăng mức giảm, hạ đơn tối thiểu hoặc mở rộng đối tượng."})
    return {"campaign_id": rp["campaign_id"], "through_day": day, "voucher_before": v_cur, "voucher_after": v_new,
            "before": before, "after": after,
            "rr_benchmark": {"before": round(b_cur["rr"], 4), "after": round(b_new["rr"], 4), "n": b_new["n"], "basis": b_new["basis"]},
            "factors": {"redeem_rate": round(fr, 4), "cost_per_redeem": round(eff_ratio, 4)},
            "method": "tốc độ 3 ngày gần nhất × thay đổi tỉ lệ dùng theo benchmark cùng thiết kế; chặn theo ngân sách còn lại",
            "warnings": warnings}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--campaign", required=True)
    ap.add_argument("--replay", required=True)
    ap.add_argument("--change", required=True)
    ap.add_argument("--data-dir", default=str(bm.DEFAULT_DATA))
    ap.add_argument("--out")
    a = ap.parse_args()
    load = lambda p: json.load(open(p, encoding="utf-8"))
    res = estimate(load(a.campaign), load(a.replay), load(a.change), a.data_dir)
    txt = json.dumps(res, ensure_ascii=False, indent=2)
    if a.out:
        Path(a.out).write_text(txt, encoding="utf-8")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        print(txt)


if __name__ == "__main__":
    main()
