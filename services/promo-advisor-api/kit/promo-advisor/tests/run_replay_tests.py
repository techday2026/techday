"""Test tool replay.py (mock). Chạy: python tests/run_replay_tests.py"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import replay  # noqa: E402

DATA = ROOT / "mock_data" / "output"
fails = []


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + (f"  {detail}" if detail and not cond else ""))
    if not cond:
        fails.append(name)


r7 = replay.run("REPLAY_BM_01", 7, DATA)
check("7 ngày trả đúng 7 dòng", len(r7["days"]) == 7)
check("hour_histogram đủ 24 giờ", all(len(d["hour_histogram"]) == 24 for d in r7["days"]))
check("budget_used_pct lũy kế tăng dần", all(a["budget_used_pct"] <= b["budget_used_pct"] for a, b in zip(r7["days"], r7["days"][1:])))
check("actual = tổng redeem theo ngày", r7["forecast_vs_actual"]["redeems_actual"] == sum(d["redeems"] for d in r7["days"]))
check("ngày 7 thấp hơn kế hoạch 20-45% (câu chuyện demo)", -45 <= r7["forecast_vs_actual"]["delta_pct"] <= -20, r7["forecast_vs_actual"]["delta_pct"])
codes = {w["code"] for w in r7["warnings"]}
check("có PACE_BELOW_PLAN", "PACE_BELOW_PLAN" in codes, codes)
check("có SEGMENT_LOW_CONVERSION", "SEGMENT_LOW_CONVERSION" in codes, codes)
check("luôn cảnh báo REPLAY_MOCK khi data mock", "REPLAY_MOCK" in codes)
check("min_spend / AOV được báo", r7["signals"]["min_spend_over_aov"] > 0)
check("khung giờ cao điểm là trưa/chiều", set(r7["signals"]["top_hours"]) <= {11, 12, 17, 18, 19})
check("active chuyển đổi cao nhất", r7["signals"]["segments"][0]["segment"] == "active")
r99 = replay.run("REPLAY_BM_01", 99, DATA)
check("through_day bị kẹp về duration", r99["through_day"] == r99["duration_days"])
try:
    replay.run("NO_SUCH", 3, DATA)
    check("campaign lạ phải báo lỗi", False)
except SystemExit as e:
    check("campaign lạ phải báo lỗi", "NO_SUCH" in str(e))
json.dumps(r7, ensure_ascii=False)

print(f"\n{'OK' if not fails else 'FAILED: ' + ', '.join(fails)}")
sys.exit(1 if fails else 0)
