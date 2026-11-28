"""
Tool get_industry_benchmark  (S1 Profile + S2 Benchmark).

  S1: dựng merchant profile (schema merchant_profile.schema.json). Mỗi field có `source`
      (data / declared / industry_default / missing). Merchant internal (merchant_id có trong dim_merchant)
      lấy từ data; external lấy từ input + default ngành.
  S2: peer group theo fallback của knowledge/common.yaml (loại campaign is_budget_capped),
      trả RR / cost per redeem trung vị, và hàm expected_rr() so trong CÙNG dải thiết kế.

Ngành người dùng mô tả bằng chữ -> resolve_industry() gợi ý ngành gần nhất (agent hỏi xác nhận);
không khớp -> 'overall' (benchmark mọi ngành, confidence thấp).

Dữ liệu mặc định là MOCK (mock_data/output). Chỉ dùng thư viện chuẩn + pyyaml.

  python scripts/benchmark.py --input in.json [--out out.json] [--data-dir mock_data/output]
  in.json: {"industry": "tiệm bánh mì" | "fnb_restaurant", "scale": "micro", "objective": "increase_aov",
            "budget": 10000000, "days": 14, "aov": 35000, "margin_pct": 0.5, "region": "HCM", ...}
"""
import argparse
import csv
import json
import statistics
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
KNOW = ROOT / "knowledge"
DEFAULT_DATA = ROOT / "mock_data" / "output"
_VN = timezone(timedelta(hours=7))


def load_yaml(p):
    with open(p, encoding="utf-8") as f:
        return yaml.safe_load(f)


def read_csv(p):
    with open(p, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def num(x):
    if x is None or x == "":
        return None
    try:
        return float(x)
    except ValueError:
        return None


class Knowledge:
    def __init__(self):
        self.common = load_yaml(KNOW / "common.yaml")
        self.ind = load_yaml(KNOW / "industry_defaults.yaml")
        self.design = load_yaml(KNOW / "design.yaml")
        self.pb = {}
        for f in (KNOW / "objectives").glob("*.yaml"):
            d = load_yaml(f)
            self.pb[d["objective"]] = d


# ---------------------------------------------------------------------------
# Ngành
def resolve_industry(value, k):
    """value: mã ngành của kit, chữ tự do, hoặc None. Trả dict {industry, status, candidates}."""
    codes = list(k.ind["industries"])
    if value in codes:
        return {"industry": value, "status": "exact", "candidates": []}
    if value in ("overall", None, ""):
        return {"industry": "overall", "status": "overall", "candidates": []}
    text = str(value).lower()
    cands = []
    for code, words in k.design["industry_aliases"].items():
        hit = [w for w in words if w in text]
        if hit:
            cands.append({"industry": code, "label": k.ind["industries"][code]["label"],
                          "reason": f"khớp từ khóa '{hit[0]}'", "_score": max(len(w) for w in hit)})
    cands.sort(key=lambda c: -c["_score"])
    for c in list(cands):
        for nb in k.design["industry_neighbors"].get(c["industry"], []):
            if all(x["industry"] != nb for x in cands):
                cands.append({"industry": nb, "label": k.ind["industries"][nb]["label"],
                              "reason": f"ngành gần {c['label']}", "_score": 0})
    for c in cands:
        c.pop("_score")
    if not cands:
        return {"industry": "overall", "status": "overall", "candidates": [],
                "note": "Không ngành nào khớp: dùng benchmark tổng mọi ngành, confidence thấp"}
    return {"industry": cands[0]["industry"], "status": "suggested", "candidates": cands,
            "note": "Agent hỏi người dùng xác nhận ngành; từ chối hết thì dùng industry=overall"}


# ---------------------------------------------------------------------------
# Dữ liệu campaign (đã loại is_budget_capped)
_cache = {}


def load_campaigns(data_dir):
    key = str(data_dir)
    if key in _cache:
        return _cache[key]
    d = Path(data_dir)
    perf = {r["campaign_id"]: r for r in read_csv(d / "campaign_perf.csv")}
    rows = []
    for h in read_csv(d / "campaign_history.csv"):
        p = perf.get(h["campaign_id"])
        if not p or p["is_budget_capped"] == "True":
            continue
        stock = num(p["vc_stock"])
        redeem = num(p["vc_redeem"])
        if not stock or redeem is None:
            continue
        eff = num(h["effective_discount"])
        aov = num(h["merchant_aov_at_launch"])
        ms = num(h["min_spend"]) or 0
        rows.append({
            "industry": h["industry"], "scale": h["scale"], "objective": h["objective"],
            "scope": h["voucher_scope"], "type": h["voucher_type"],
            "eff": eff, "eff_pct": num(h["effective_discount_pct"]),
            "ms_ratio": (ms / aov) if (aov and ms) else 0.0,
            "aov": aov, "rr": redeem / stock, "cpr": num(p["cost_per_redeem"]),
            "gmv_per_cost": num(p["gmv_per_cost"]), "duration": num(h["duration_days"]),
        })
    _cache[key] = rows
    return rows


def peer_group(rows, industry, scale, objective, scope, k):
    """Fallback theo common.confidence.benchmark_fallback_order. 'overall' bỏ điều kiện ngành."""
    min_n = k.common["confidence"]["benchmark_min_sample"]
    spec = {"industry": industry, "scale": scale, "objective": objective, "voucher_scope": scope}
    tried = []
    order = [[f for f in lvl] for lvl in k.common["confidence"]["benchmark_fallback_order"]]
    # thêm tầng cuối: chỉ objective (mọi ngành), rồi mọi campaign
    order.append(["objective"])
    order.append([])
    best = None
    for i, lvl in enumerate(order):
        sel = rows
        for f in lvl:
            if f == "industry":
                if industry == "overall":
                    continue
                sel = [r for r in sel if r["industry"] == industry]
            elif f == "scale":
                sel = [r for r in sel if r["scale"] == scale]
            elif f == "objective":
                sel = [r for r in sel if r["objective"] == objective]
            elif f == "voucher_scope":
                sel = [r for r in sel if r["scope"] == scope]
        tried.append({"level": lvl, "n": len(sel)})
        best = (i, lvl, sel)
        if len(sel) >= min_n:
            break
    i, lvl, sel = best
    return {"rows": sel, "n": len(sel), "level_index": i, "level": lvl, "tried": tried,
            "min_sample": min_n, "levels_total": len(order)}


def median(xs):
    xs = [x for x in xs if x is not None]
    return statistics.median(xs) if xs else None


def expected_rr(peers, eff_pct, ms_ratio, k):
    """RR trung vị của peer trong cùng dải thiết kế. Trả (rr, n_band, note)."""
    band = k.design["benchmark"]["design_band"]
    min_band = k.design["benchmark"]["min_band_sample"]
    rows = peers["rows"]
    for mult, label in ((1, "dải thiết kế"), (2, "dải thiết kế mở rộng")):
        sel = [r for r in rows if r["eff_pct"] is not None
               and abs(r["eff_pct"] - eff_pct) <= band["eff_pct"] * mult
               and abs(r["ms_ratio"] - ms_ratio) <= band["min_spend_ratio"] * mult]
        if len(sel) >= min_band:
            return median([r["rr"] for r in sel]), len(sel), label
    return median([r["rr"] for r in rows]), len(rows), "trung vị cả peer group (thiếu mẫu cùng thiết kế)"


def summary(peers, scale, k):
    rows = peers["rows"]
    by_type = []
    for t in sorted({r["type"] for r in rows}):
        s = [r for r in rows if r["type"] == t]
        by_type.append({"voucher_type": t, "redeem_rate": round(median([r["rr"] for r in s]), 4), "n": len(s)})
    return {
        "n_campaigns": peers["n"],
        "peer_group": "+".join(peers["level"]) if peers["level"] else "all",
        "peer_fallback_level": peers["level_index"],
        "redeem_rate": round(median([r["rr"] for r in rows]), 4) if rows else None,
        "cost_per_redeem_vnd": round(median([r["cpr"] for r in rows])) if rows else None,
        "aov_vnd": round(median([r["aov"] for r in rows])) if rows else None,
        "gmv_per_cost": round(median([r["gmv_per_cost"] for r in rows]), 2) if rows else None,
        "by_voucher_type": by_type,
        "excluded": "campaign is_budget_capped bị loại khi tính RR",
        "sample_ok": peers["n"] >= peers["min_sample"],
        "tried": peers["tried"],
    }


# ---------------------------------------------------------------------------
# Profile
def fld(value, source):
    return {"value": value, "source": source}


def build_profile(inp, data_dir=DEFAULT_DATA, k=None):
    k = k or Knowledge()
    ind_res = resolve_industry(inp.get("industry"), k)
    industry = ind_res["industry"]
    scale = inp.get("scale")
    obj = k.pb.get(inp.get("objective"))
    if obj is None:
        raise SystemExit(f"objective không hợp lệ: {inp.get('objective')} (có: {', '.join(k.pb)})")
    ind_cfg = k.ind["industries"].get(industry)       # None nếu overall
    mode = "external"
    internal = None
    mid = inp.get("merchant_id")
    d = Path(data_dir)
    if mid and (d / "dim_merchant.csv").exists():
        dm = {r["merchant_id"]: r for r in read_csv(d / "dim_merchant.csv")}
        if mid in dm:
            internal = dm[mid]
            mode = "internal"
            industry = internal["industry"]
            ind_res = {"industry": industry, "status": "exact", "candidates": []}
            ind_cfg = k.ind["industries"][industry]
            scale = internal["scale"]
    if scale not in k.ind["scales"]:
        scale = scale if scale in k.ind["scales"] else "small"

    def pick(name, default_getter=None, internal_val=None):
        if internal_val is not None:
            return fld(internal_val, "data")
        if inp.get(name) is not None:
            return fld(inp[name], "declared")
        if default_getter and ind_cfg:
            v = default_getter()
            if v is not None:
                return fld(v, "industry_default")
        return fld(None, "missing")

    internal_monthly = None
    recency = {}
    if internal:
        ms = [r for r in read_csv(d / "merchant_monthly_agg.csv") if r["merchant_id"] == mid]
        internal_monthly = sorted(ms, key=lambda r: r["partition_month"])[-1] if ms else None
        recency = {r["recency_bucket"]: int(r["user_count"]) for r in read_csv(d / "merchant_customer_recency.csv")
                   if r["merchant_id"] == mid}

    int_aov = num(internal_monthly["aov"]) if internal_monthly else None
    business = {
        "aov": pick("aov", lambda: ind_cfg["aov"][scale], int_aov),
        "monthly_txn": pick("monthly_txn", None, num(internal_monthly["monthly_txn"]) if internal_monthly else None),
        "monthly_users": pick("monthly_users", None, num(internal_monthly["monthly_users"]) if internal_monthly else None),
        "repeat_rate_30d": pick("repeat_rate_30d", lambda: ind_cfg["repeat_rate_30d"],
                                num(internal_monthly["repeat_rate_30d"]) if internal_monthly else None),
        "margin_pct": pick("margin_pct", lambda: ind_cfg["margin_pct"]),
        "peak_hours": pick("peak_hours", lambda: ind_cfg["peak_hours"]),
        "offpeak_hours": pick("offpeak_hours", lambda: ind_cfg["offpeak_hours"]),
    }
    merchant = {
        "merchant_id": mid if internal else None,
        "merchant_name": fld(internal["merchant_name"], "data") if internal else
        (fld(inp["merchant_name"], "declared") if inp.get("merchant_name") else fld(None, "missing")),
        "industry": fld(industry, "data" if internal else ("declared" if ind_res["status"] == "exact" else
                                                           ("declared" if inp.get("industry_confirmed") else "industry_default"))),
        "scale": fld(scale, "data" if internal else ("declared" if inp.get("scale") else "industry_default")),
        "region": pick("region", None, internal["region"] if internal else None),
        "branch_count": pick("branch_count", None, int(internal["branch_count"]) if internal else None),
    }
    customers = {b: fld(recency.get(b), "data") if b in recency else fld(None, "missing")
                 for b in ("active", "lapsed", "dormant")}

    # completeness / confidence
    weights = k.common["confidence"]["field_source_weight"]
    flat = {**{f"{x}": merchant[x] for x in ("industry", "scale", "region", "branch_count")},
            **{x: business[x] for x in ("aov", "margin_pct", "repeat_rate_30d", "peak_hours", "offpeak_hours")}}
    keys = k.design["profile_fields"]
    prof_conf = sum(weights.get(flat[x]["source"], 0.0) for x in keys) / len(keys)
    provided = sum(1 for x in keys if flat[x]["source"] in ("data", "declared"))
    req = obj["required_inputs"]
    have = {"industry": merchant["industry"]["value"] not in (None, "overall"), "scale": True,
            "budget": inp.get("budget") is not None, "aov": business["aov"]["value"] is not None,
            "product_name": bool(inp.get("products")), "product_price": bool(inp.get("products"))}
    missing_req = [r for r in req if not have.get(r, True)]
    if "aov" in req and business["aov"]["source"] == "industry_default":
        pass  # có default nên không thiếu, nhưng agent nên nhắc nhập AOV thật (xem warnings của design_plan)
    rec = obj.get("recommended_inputs", [])
    rec_map = {"aov": business["aov"], "margin_pct": business["margin_pct"], "region": merchant["region"],
               "repeat_rate_30d": business["repeat_rate_30d"], "offpeak_hours": business["offpeak_hours"],
               "customer_recency": customers["active"]}
    missing_rec = [r for r in rec if r in rec_map and rec_map[r]["source"] in ("missing", "industry_default")]

    profile = {
        "mode": mode,
        "generated_at": datetime.now(_VN).isoformat(timespec="seconds"),
        "merchant": merchant, "business": business, "customers": customers,
        "objective": {"code": obj["objective"], "raw_text": inp.get("objective_text", ""),
                      "match_confidence": inp.get("objective_match_confidence", 1.0 if inp.get("objective") else 0.0),
                      "alternatives": inp.get("objective_alternatives", [])},
        "budget": {"amount": inp.get("budget"), "duration_days": inp.get("days")},
        "completeness": {
            "missing_required": missing_req, "missing_recommended": missing_rec,
            "filled_by_default": [x for x in keys if flat[x]["source"] == "industry_default"],
            "profile_confidence": round(prof_conf, 3),
            "input_completeness_pct": round(100 * provided / len(keys), 1)},
    }
    if inp.get("products"):
        profile["products"] = inp["products"]
    return profile, ind_res


def get_industry_benchmark(inp, data_dir=DEFAULT_DATA):
    k = Knowledge()
    profile, ind_res = build_profile(inp, data_dir, k)
    industry = ind_res["industry"]
    scale = profile["merchant"]["scale"]["value"]
    objective = profile["objective"]["code"]
    scope = inp.get("voucher_scope") or k.pb[objective]["voucher_rules"]["scope"]
    peers = peer_group(load_campaigns(data_dir), industry, scale, objective, scope, k)
    summ = summary(peers, scale, k)
    return {
        "profile": profile,
        "industry_resolution": ind_res,
        "benchmark": summ,
        "data_as_of": "mock (2025-01..2026-10)" if Path(data_dir) == DEFAULT_DATA else "custom",
        "source": "mock" if Path(data_dir) == DEFAULT_DATA else "custom",
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--out")
    ap.add_argument("--data-dir", default=str(DEFAULT_DATA))
    a = ap.parse_args()
    with open(a.input, encoding="utf-8") as f:
        inp = json.load(f)
    out = get_industry_benchmark(inp, a.data_dir)
    txt = json.dumps(out, ensure_ascii=False, indent=2)
    if a.out:
        Path(a.out).write_text(txt, encoding="utf-8")
        print(f"ghi {a.out}")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        print(txt)


if __name__ == "__main__":
    main()
