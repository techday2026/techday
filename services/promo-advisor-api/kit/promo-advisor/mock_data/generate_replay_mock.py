"""
Sinh MOCK replay cho tool fetch_campaign_performance (DA3).
Một campaign giả "REPLAY_BM_01" cho tiệm bánh mì (fnb_restaurant, micro, increase_aov), 14 ngày.
Câu chuyện cài sẵn (để demo/test chẩn đoán):
  - Sau 7 ngày redeem thấp hơn kế hoạch ~25-30% (min spend cao so với AOV)
  - Khách active chuyển đổi tốt, never_* gần như không
  - Redeem dồn vào khung trưa 11-13h và chiều 17-19h
Số là MOCK. Bản nộp thay bằng 04_replay.sql chạy trên campaign thật cùng ngành (cùng schema).

Chạy:  python mock_data/generate_replay_mock.py
Output: mock_data/output/replay_daily.csv, replay_campaigns.csv
"""
import csv
import random
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent / "output"
random.seed(7)

CID = "REPLAY_BM_01"
DURATION = 14
AOV = 35_000

# Kế hoạch lấy từ design_plan cho test case bánh mì (primary + secondary), để replay khớp với Plan trên UI
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import json  # noqa: E402
import design_plan  # noqa: E402

_inp = json.load(open(Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "banh_mi_demo" / "plan_input.json",
                      encoding="utf-8"))
_plan = design_plan.design(_inp)
_opts = [o for o in (_plan["primary"], _plan["secondary"]) if o]
PLANNED_BUDGET = _plan["plan_version_inputs"]["budget_vnd"]
VC_STOCK = sum(o["vc_stock"] for o in _opts)
FORECAST_REDEEMS = _plan["totals"]["redeems"]
EFFECTIVE_DISCOUNT = int(round(_plan["totals"]["cost_vnd"] / _plan["totals"]["redeems"]))
MIN_SPEND = _plan["primary"]["min_spend"]
VOUCHER_TYPE = _plan["primary"]["voucher_type"]
TARGET_PACE_DAY7 = 0.69          # câu chuyện: ngày 7 đạt ~69% kế hoạch pro-rata (-31%)

SEG_SHARE = {"active": 0.30, "lapsed": 0.20, "never_vertical": 0.30, "never_other": 0.20}   # tỷ trọng phát
_REL_CONV = {"active": 1.0, "lapsed": 0.63, "never_vertical": 0.25, "never_other": 0.067}  # quan hệ giữa segment
HOUR_W = [0.2, 0.1, 0.1, 0.1, 0.2, 0.5, 1.5, 3, 3.5, 3, 4, 9, 9, 5, 3, 3, 4, 8, 8, 5, 3, 2, 1, 0.5]
HOUR_P = [w / sum(HOUR_W) for w in HOUR_W]


def day_weight(d):                   # phát voucher dồn đầu kỳ rồi giảm
    return 1.0 / (1 + 0.18 * (d - 1))


tot_w = sum(day_weight(d) for d in range(1, DURATION + 1))
# chuẩn hóa conv để ngày 7 đạt TARGET_PACE_DAY7 so với kế hoạch pro-rata
_w7 = sum(day_weight(d) for d in range(1, 8)) / tot_w
_rel = sum(SEG_SHARE[sg] * _REL_CONV[sg] for sg in SEG_SHARE)
_base = TARGET_PACE_DAY7 * FORECAST_REDEEMS * 7 / DURATION / (VC_STOCK * 0.93 * _w7 * _rel)
SEG_CONV = {sg: min(0.95, _base * _REL_CONV[sg]) for sg in SEG_SHARE}
rows = []
for d in range(1, DURATION + 1):
    day_delivery = VC_STOCK * 0.93 * day_weight(d) / tot_w
    for seg, share in SEG_SHARE.items():
        seg_del = round(day_delivery * share)
        seg_red = min(seg_del, round(seg_del * SEG_CONV[seg] * random.uniform(0.9, 1.1)))
        del_h = [0] * 24
        red_h = [0] * 24
        for h in random.choices(range(24), weights=HOUR_P, k=seg_del):
            del_h[h] += 1
        for h in random.choices(range(24), weights=HOUR_P, k=seg_red):
            red_h[h] += 1
        for h in range(24):
            dl, rd = del_h[h], min(red_h[h], del_h[h]) if del_h[h] else 0
            if dl == 0:
                continue
            basket = AOV * random.uniform(1.15, 1.35)
            rows.append({"campaign_id": CID, "day": d, "segment": seg, "hour": h,
                         "vc_delivery": dl, "vc_redeem": rd,
                         "actual_cost": rd * EFFECTIVE_DISCOUNT, "gmv": int(rd * basket)})

with open(OUT / "replay_daily.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0]))
    w.writeheader()
    w.writerows(rows)

with open(OUT / "replay_campaigns.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=["campaign_id", "industry", "scale", "objective", "voucher_type", "effective_discount",
                                      "min_spend", "merchant_aov", "vc_stock", "planned_budget", "duration_days",
                                      "forecast_redeems", "source"])
    w.writeheader()
    w.writerow({"campaign_id": CID, "industry": "fnb_restaurant", "scale": "micro", "objective": "increase_aov",
                "voucher_type": VOUCHER_TYPE, "effective_discount": EFFECTIVE_DISCOUNT, "min_spend": MIN_SPEND,
                "merchant_aov": AOV, "vc_stock": VC_STOCK, "planned_budget": PLANNED_BUDGET,
                "duration_days": DURATION, "forecast_redeems": FORECAST_REDEEMS, "source": "mock"})

print(f"{len(rows)} rows, stock={VC_STOCK}, forecast_redeems={FORECAST_REDEEMS}")
