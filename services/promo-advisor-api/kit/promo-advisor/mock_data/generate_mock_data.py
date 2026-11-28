"""
Sinh mock data cho Merchant Promotion Advisor (giai đoạn voucher suggestion).

Đọc knowledge/industry_defaults.yaml + knowledge/objectives/*.yaml để data
nhất quán với knowledge. Các pattern được CÀI CÓ CHỦ ĐÍCH (xem PATTERNS bên dưới)
để test skill 2–3 có suy luận đúng không.

Chạy:  python generate_mock_data.py --seed 42 --merchants 400 --campaigns 3000
Output: mock_data/output/*.csv
"""
import argparse
import glob
import math
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

ROOT = Path(__file__).resolve().parents[1]
KNOW = ROOT / "knowledge"
OUT = Path(__file__).resolve().parent / "output"

# ---------------------------------------------------------------------------
# PATTERNS cài vào data (đáp án để test)
#  P1  RR tăng theo % giảm thực tế nhưng bão hòa (diminishing return)
#  P2  min_spend / AOV càng cao → RR càng thấp (phạt khi ratio > 1)
#  P3  RR nền khác nhau theo ngành (base_rr trong industry_defaults)
#  P4  Quy mô lớn → RR cao hơn (traffic tự nhiên)
#  P5  Objective: retention cao nhất, winback thấp nhất
#  P6  Campaign dài hơn → RR cao hơn, bão hòa sau ~3 tuần
#  P7  Product-scope (push_new_product) chiếm ~12% campaign → benchmark mỏng
#  P8  Budget cạn thì campaign dừng → budget_utilization ≤ 1, RR bị chặn trên
#      (is_budget_capped = True). Benchmark RR nên tách/loại các campaign này.
# ---------------------------------------------------------------------------
OBJ_MULT = {
    "acquisition_new_user": 0.80,
    "winback": 0.65,
    "retention_frequency": 1.25,
    "increase_aov": 0.85,
    "offpeak_traffic": 0.80,
    "push_new_product": 0.90,
}
OBJ_SHARE = {
    "acquisition_new_user": 0.24,
    "winback": 0.14,
    "retention_frequency": 0.20,
    "increase_aov": 0.16,
    "offpeak_traffic": 0.14,
    "push_new_product": 0.12,
}
SCALE_MULT = {"micro": 0.85, "small": 0.95, "medium": 1.05, "chain": 1.15}
SCALE_SHARE = {"micro": 0.35, "small": 0.35, "medium": 0.20, "chain": 0.10}
REGION_SHARE = {"HCM": 0.45, "HN": 0.30, "DN": 0.10, "OTHER": 0.15}
OFF_DESIGN_SHARE = 0.12   # campaign thiết kế lệch playbook → tạo variance

NAME_PREFIX = {
    "fnb_cafe_tea": ["Cafe", "Trà Sữa", "Coffee", "Tiệm Trà"],
    "fnb_restaurant": ["Quán", "Nhà Hàng", "Bếp", "Cơm"],
    "retail_convenience": ["Tạp Hóa", "Minimart", "Cửa Hàng"],
    "fashion": ["Shop", "Boutique", "Thời Trang"],
    "beauty_spa": ["Spa", "Nail", "Beauty"],
}
NAME_WORD = ["Mộc", "An", "Phúc", "Xanh", "Nhà", "Sài Gòn", "Hạ", "Mây", "Lam",
             "Gió", "Nắng", "Bống", "Cúc", "Sen", "Đồng", "Hồng", "Kem", "Cam"]


def load_knowledge():
    ind = yaml.safe_load(open(KNOW / "industry_defaults.yaml"))
    pbs = {}
    for f in glob.glob(str(KNOW / "objectives" / "*.yaml")):
        d = yaml.safe_load(open(f))
        pbs[d["objective"]] = d
    return ind, pbs


def pick(rng, share: dict):
    keys = list(share)
    p = np.array([share[k] for k in keys], dtype=float)
    return keys[rng.choice(len(keys), p=p / p.sum())]


def round_to(x, step):
    return int(max(step, round(x / step) * step))


# ---------------------------------------------------------------------------
def gen_merchants(rng, ind, n):
    rows = []
    industries = list(ind["industries"])
    for i in range(n):
        industry = industries[rng.integers(len(industries))]
        scale = pick(rng, SCALE_SHARE)
        bmin, bmax = ind["scales"][scale]["branch_count"]
        rows.append({
            "merchant_id": f"M{i+1:05d}",
            "merchant_name": f"{rng.choice(NAME_PREFIX[industry])} {rng.choice(NAME_WORD)} {i+1:03d}",
            "industry": industry,
            "scale": scale,
            "region": pick(rng, REGION_SHARE),
            "branch_count": int(rng.integers(bmin, bmax + 1)),
            "onboard_date": (date(2023, 1, 1) + timedelta(days=int(rng.integers(0, 900)))).isoformat(),
        })
    return pd.DataFrame(rows)


def gen_monthly(rng, ind, merchants, months):
    rows = []
    for m in merchants.itertuples():
        d = ind["industries"][m.industry]
        tmin, tmax = ind["scales"][m.scale]["monthly_txn"]
        base_txn = rng.uniform(tmin, tmax)
        aov_base = d["aov"][m.scale] * rng.lognormal(0, 0.15)
        repeat = float(np.clip(d["repeat_rate_30d"] * rng.lognormal(0, 0.2), 0.02, 0.8))
        for k, pm in enumerate(months):
            seasonal = 1 + 0.08 * math.sin(2 * math.pi * k / 12) + rng.normal(0, 0.05)
            txn = int(base_txn * seasonal)
            aov = aov_base * rng.lognormal(0, 0.04)
            users = int(txn / (1 + 3 * repeat))
            rows.append({
                "merchant_id": m.merchant_id,
                "partition_month": pm,
                "monthly_txn": txn,
                "monthly_users": users,
                "gmv": int(txn * aov),
                "aov": round_to(aov, 1000),
                "repeat_rate_30d": round(repeat, 3),
                "peak_hour_txn_share": round(float(rng.uniform(0.45, 0.65)), 3),
                "offpeak_hour_txn_share": round(float(rng.uniform(0.08, 0.20)), 3),
            })
    return pd.DataFrame(rows)


def gen_recency(rng, monthly, snapshot):
    last = monthly.sort_values("partition_month").groupby("merchant_id").tail(1)
    rows = []
    for r in last.itertuples():
        active = int(r.monthly_users * rng.uniform(0.85, 1.0))
        rows += [
            {"merchant_id": r.merchant_id, "snapshot_date": snapshot, "recency_bucket": "active",
             "user_count": active},
            {"merchant_id": r.merchant_id, "snapshot_date": snapshot, "recency_bucket": "lapsed",
             "user_count": int(active * rng.uniform(1.0, 2.5))},
            {"merchant_id": r.merchant_id, "snapshot_date": snapshot, "recency_bucket": "dormant",
             "user_count": int(active * rng.uniform(1.0, 3.0))},
        ]
    return pd.DataFrame(rows)


# ---------------------------------------------------------------------------
def design_voucher(rng, pb, aov, off_design):
    """Chọn tham số voucher theo playbook (hoặc lệch playbook nếu off_design)."""
    vr = pb["voucher_rules"]
    scope = vr["scope"]
    vtype = rng.choice(vr["types"])
    lo, hi = vr["effective_discount_pct"]
    if off_design:
        lo, hi = 0.03, 0.55

    product_price = None
    if scope == "product":
        product_price = round_to(aov * rng.uniform(0.3, 0.9), 1000)
        basket = product_price
        min_spend = 0
    else:
        ms = vr.get("min_spend", {})
        r_lo = ms.get("min_ratio_to_aov", 0.5)
        r_hi = ms.get("max_ratio_to_aov", 1.0)
        if off_design:
            r_lo, r_hi = 0.5, 2.2
        min_spend = round_to(aov * rng.uniform(r_lo, r_hi), 5000)
        basket = max(aov, min_spend)

    eff_pct_target = rng.uniform(lo, hi)
    if vtype == "fixed_amount":
        discount_amount = round_to(basket * eff_pct_target, 1000)
        discount_pct, cap = None, None
        eff = discount_amount
    else:
        discount_pct = int(np.clip(round(eff_pct_target * rng.uniform(1.0, 1.6) * 100 / 5) * 5, 5, 70))
        cap = round_to(basket * eff_pct_target, 1000)
        discount_amount = None
        eff = min(discount_pct / 100 * basket, cap)

    dlo, dhi = vr["duration_days"]
    duration = int(rng.integers(dlo, dhi + 1)) if not off_design else int(rng.integers(5, 61))
    ul = vr["usage_limit_per_user"]
    usage_limit = int(rng.integers(ul[0], ul[1] + 1)) if isinstance(ul, list) else int(ul)

    return {
        "voucher_scope": scope, "voucher_type": str(vtype),
        "discount_pct": discount_pct, "discount_amount": discount_amount, "cap_amount": cap,
        "min_spend": min_spend, "product_price": product_price,
        "usage_limit_per_user": usage_limit, "duration_days": duration,
        "_basket": basket, "_eff": eff, "_eff_pct": eff / basket,
    }


def true_rr(ind_cfg, scale, objective, v, aov, rng):
    f_disc = (1 - math.exp(-v["_eff_pct"] / 0.12)) / (1 - math.exp(-0.20 / 0.12))       # P1
    ratio = (v["min_spend"] / aov) if v["min_spend"] else 0.0
    g_ms = math.exp(-1.8 * max(0.0, ratio - 1.0))                                       # P2
    h_dur = (0.6 + 0.4 * (1 - math.exp(-v["duration_days"] / 10))) / 0.9               # P6
    rr = ind_cfg["base_rr"] * SCALE_MULT[scale] * OBJ_MULT[objective] * f_disc * g_ms * h_dur
    rr *= rng.lognormal(0, 0.22)
    return float(np.clip(rr, 0.005, 0.95))


def gen_campaigns(rng, ind, pbs, merchants, monthly, n, start, end):
    aov_last = monthly.sort_values("partition_month").groupby("merchant_id").tail(1).set_index("merchant_id")
    hist, perf = [], []
    span = (end - start).days
    for i in range(n):
        m = merchants.iloc[rng.integers(len(merchants))]
        objective = pick(rng, OBJ_SHARE)
        pb = pbs[objective]
        icfg = ind["industries"][m.industry]
        aov = float(aov_last.loc[m.merchant_id, "aov"])
        mtxn = float(aov_last.loc[m.merchant_id, "monthly_txn"])
        off = rng.random() < OFF_DESIGN_SHARE
        v = design_voucher(rng, pb, aov, off)

        sd = start + timedelta(days=int(rng.integers(0, span - 60)))
        ed = sd + timedelta(days=v["duration_days"] - 1)
        stock = max(50, round_to(mtxn * rng.uniform(0.05, 0.30), 10))
        planned_rr = rng.uniform(0.10, 0.45)   # operator thường ước RR lệch thực tế
        planned_budget = round_to(stock * v["_eff"] * planned_rr, 100000)

        rr = true_rr(icfg, m.scale, objective, v, aov, rng)
        redeem = int(rng.binomial(stock, rr))
        cost_per = v["_eff"] * rng.uniform(0.93, 1.0)
        budget_capped = redeem * cost_per > planned_budget
        if budget_capped:                                                               # P8
            redeem = int(planned_budget // cost_per)
        delivery = max(redeem, int(stock * rng.uniform(0.6, 1.0)))
        actual_cost = int(redeem * cost_per)
        basket_real = v["_basket"] * rng.uniform(1.0, 1.15)
        gmv = int(redeem * (basket_real if v["voucher_scope"] == "bill" else aov * rng.uniform(1.0, 1.2)))

        time_window = None
        if objective == "offpeak_traffic":
            time_window = icfg["offpeak_hours"][rng.integers(len(icfg["offpeak_hours"]))]

        cid = f"C{i+1:06d}"
        hist.append({
            "campaign_id": cid, "merchant_id": m.merchant_id, "industry": m.industry,
            "scale": m.scale, "region": m.region, "objective": objective,
            "voucher_scope": v["voucher_scope"], "voucher_type": v["voucher_type"],
            "discount_pct": v["discount_pct"], "discount_amount": v["discount_amount"],
            "cap_amount": v["cap_amount"], "min_spend": v["min_spend"],
            "product_price": v["product_price"], "merchant_aov_at_launch": int(aov),
            "effective_discount": int(v["_eff"]), "effective_discount_pct": round(v["_eff_pct"], 4),
            "usage_limit_per_user": v["usage_limit_per_user"], "time_window": time_window,
            "start_date": sd.isoformat(), "end_date": ed.isoformat(),
            "duration_days": v["duration_days"], "vc_stock": stock,
            "planned_budget": planned_budget, "is_off_playbook": off,
        })
        perf.append({
            "campaign_id": cid, "vc_stock": stock, "vc_delivery": delivery, "vc_redeem": redeem,
            "is_budget_capped": bool(budget_capped),
            "user_redeem": int(redeem / rng.uniform(1.0, max(1.0, v["usage_limit_per_user"] * 0.6))),
            "actual_cost": actual_cost, "gmv": gmv,
            "redemption_rate": round(redeem / stock, 4),
            "redemption_rate_delivery": round(redeem / delivery, 4) if delivery else None,
            "budget_utilization": round(actual_cost / planned_budget, 4) if planned_budget else None,
            "cost_per_redeem": round(actual_cost / redeem, 0) if redeem else None,
            "gmv_per_cost": round(gmv / actual_cost, 2) if actual_cost else None,
        })
    return pd.DataFrame(hist), pd.DataFrame(perf)


# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--merchants", type=int, default=400)
    ap.add_argument("--campaigns", type=int, default=3000)
    a = ap.parse_args()

    rng = np.random.default_rng(a.seed)
    ind, pbs = load_knowledge()
    OUT.mkdir(parents=True, exist_ok=True)

    months = [f"{y}{m:02d}01" for y in (2025, 2026) for m in range(1, 13)][:22]   # 2025-01 → 2026-10
    merchants = gen_merchants(rng, ind, a.merchants)
    monthly = gen_monthly(rng, ind, merchants, months)
    recency = gen_recency(rng, monthly, "2026-11-01")
    hist, perf = gen_campaigns(rng, ind, pbs, merchants, monthly, a.campaigns,
                               date(2025, 1, 1), date(2026, 10, 31))

    for c in ["discount_pct", "discount_amount", "cap_amount", "product_price"]:
        hist[c] = hist[c].astype("Int64")
    for name, df in [("dim_merchant", merchants), ("merchant_monthly_agg", monthly),
                     ("merchant_customer_recency", recency), ("campaign_history", hist),
                     ("campaign_perf", perf)]:
        df.to_csv(OUT / f"{name}.csv", index=False)
        print(f"{name:28s} {len(df):>7,d} rows")


if __name__ == "__main__":
    main()
