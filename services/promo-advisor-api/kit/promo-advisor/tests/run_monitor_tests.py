"""
Test v3.2: monitor.py (đề xuất khi đang chạy) + estimate_change.py (ước tính lại khi chỉnh).
Dùng campaign mô phỏng REPLAY_BM_01 (test case bánh mì).

Chạy:  python tests/run_monitor_tests.py
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import replay  # noqa: E402
import monitor  # noqa: E402
import estimate_change as ec  # noqa: E402

CAMP = {"industry": "fnb_restaurant", "scale": "micro", "objective": "increase_aov", "aov": 35000, "margin_pct": 0.5,
        "budget": 10000000, "duration_days": 14,
        "voucher": {"voucher_type": "fixed_amount", "voucher_scope": "bill", "discount_amount": 6000, "discount_pct": None,
                    "cap_amount": None, "min_spend": 42000}}


def main():
    fails, n = [], 0
    rp1 = replay.run("REPLAY_BM_01", 1, replay.DEFAULT_DIR)
    keys = [s["key"] for s in monitor.suggest(rp1)["suggestions"]]
    n += 1
    if keys != ["WAITING"]:
        fails.append(f"ngày 1 phải WAITING, đang {keys}")
    rp7 = replay.run("REPLAY_BM_01", 7, replay.DEFAULT_DIR)
    res = monitor.suggest(rp7)
    keys = [s["key"] for s in res["suggestions"]]
    n += 1
    if "WEAK_SEGMENT" not in keys:
        fails.append(f"ngày 7 thiếu WEAK_SEGMENT: {keys}")
    n += 1
    if res["auto_actions"]:
        fails.append("auto_actions phải rỗng khi auto_pause tắt")
    res2 = monitor.suggest(rp7, done=["narrow", "notify"])
    n += 1
    if any("narrow" in s["actions"] or "notify" in s["actions"] for s in res2["suggestions"]):
        fails.append("không được đề xuất lại hành động đã áp dụng")
    n += 1
    if monitor.suggest(rp7, status="ended")["suggestions"]:
        fails.append("chương trình đã kết thúc không có đề xuất")

    e_b = ec.estimate(CAMP, rp7, {"budget_mul": 1.1})
    n += 1
    if e_b["after"]["total_redeems"] != e_b["before"]["total_redeems"] or not any(w["code"] == "BUDGET_NOT_BINDING" for w in e_b["warnings"]):
        fails.append("tăng ngân sách khi ngân sách chưa phải giới hạn: lượt dùng phải giữ nguyên + BUDGET_NOT_BINDING")
    e_d = ec.estimate(CAMP, rp7, {"voucher": {"discount_amount": 7000}})
    n += 1
    if not (e_d["after"]["cost_per_redeem_vnd"] > e_d["before"]["cost_per_redeem_vnd"]):
        fails.append("tăng mức giảm phải tăng chi phí mỗi lượt")
    e_m = ec.estimate(CAMP, rp7, {"voucher": {"min_spend": 38000}})
    n += 1
    if not (e_m["after"]["total_redeems"] >= e_m["before"]["total_redeems"]):
        fails.append("hạ đơn tối thiểu không được làm giảm lượt dùng dự kiến")
    e_x = ec.estimate(CAMP, rp7, {"voucher": {"discount_amount": 20000}})
    n += 1
    if not any(w["code"] == "CHANGE_OVER_MARGIN" for w in e_x["warnings"]):
        fails.append("giảm 20k trên đơn 42k (lời 50%) phải cảnh báo CHANGE_OVER_MARGIN")
    for e in (e_b, e_d, e_m):
        n += 1
        a = e["after"]
        if a["total_cost_vnd"] > a["budget_vnd"] + 1:
            fails.append("chi phí dự kiến vượt ngân sách")
    sys.stdout.reconfigure(encoding="utf-8")
    print(f"{n} kiểm tra, {len(fails)} lỗi")
    for f in fails:
        print("  FAIL", f)
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
