"""Kiểm tra mock data có đúng các pattern P1–P8 đã cài. Chạy sau generate_mock_data.py."""
from pathlib import Path
import pandas as pd
O = Path(__file__).resolve().parent / "output"
h = pd.read_csv(O / "campaign_history.csv"); p = pd.read_csv(O / "campaign_perf.csv")
d = h.merge(p.drop(columns="vc_stock"), on="campaign_id")
print(f"Budget-capped: {d.is_budget_capped.mean():.1%} campaign → loại khỏi check RR")
full = d
d = d[~d.is_budget_capped]
d["ms_ratio"] = d["min_spend"] / d["merchant_aov_at_launch"]

def show(title, s): print(f"\n== {title}\n{s.round(3).to_string()}")
show("P1 RR theo % giảm thực tế (bão hòa)",
     d.groupby(pd.cut(d.effective_discount_pct, [0, .05, .1, .15, .2, .3, .45, 1]), observed=True).redemption_rate.agg(["median", "count"]))
b = d[d.voucher_scope == "bill"]
show("P2 RR theo min_spend/AOV",
     b.groupby(pd.cut(b.ms_ratio, [0, .8, 1.0, 1.2, 1.5, 3]), observed=True).redemption_rate.agg(["median", "count"]))
show("P3 RR theo ngành", d.groupby("industry").redemption_rate.median().sort_values())
show("P4 RR theo quy mô", d.groupby("scale").redemption_rate.median().reindex(["micro", "small", "medium", "chain"]))
show("P5 RR theo objective", d.groupby("objective").redemption_rate.median().sort_values())
show("P6 RR theo thời lượng",
     d.groupby(pd.cut(d.duration_days, [0, 10, 14, 21, 30, 61]), observed=True).redemption_rate.median())
show("P7 Tỷ trọng scope", d.voucher_scope.value_counts(normalize=True))
show("P8 Budget utilization", full.budget_utilization.describe()[["min", "25%", "50%", "75%", "max"]])
assert full.budget_utilization.max() <= 1.0001, "P8 fail"

# P5 thô bị nhiễu bởi thiết kế (retention giảm nhẹ, push_new_product giảm sâu, increase_aov min spend cao).
# So sánh công bằng: cùng dải % giảm và min spend ≤ AOV.
ctl = d[d.effective_discount_pct.between(0.10, 0.20) & (d.ms_ratio.fillna(0) <= 1.0)]
show("P5 (kiểm soát: giảm 10–20%, min spend ≤ AOV)", ctl.groupby("objective").redemption_rate.agg(["median", "count"]).sort_values("median"))
