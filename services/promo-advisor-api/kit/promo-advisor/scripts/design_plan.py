"""
Tool design_plan  (S3 Voucher).

Sinh ứng viên voucher theo playbook của objective -> lọc guardrail cứng -> chấm điểm 6 thành phần ->
chọn phương án chính (70% budget) và phụ (30%) -> dự báo, cảnh báo, confidence.

Mọi ngưỡng / trọng số: knowledge/common.yaml, objectives/*.yaml, design.yaml. Công thức theo common.voucher_math.
Số RR lấy từ benchmark (mock) trong cùng dải thiết kế, KHÔNG từ LLM.

  python scripts/design_plan.py --input in.json [--preference balanced|roi|growth] [--min-spend-factor 1.0]
        [--reach reach.json] [--out plan.json] [--s3-out s3_options.json]

in.json: cùng format với benchmark.py. --s3-out ghi file đúng s3_options.schema.json (primary + secondary)
để đưa thẳng vào scripts/s4_target.py.
"""
import argparse
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import benchmark as bm  # noqa: E402

DEFAULT_DATA = bm.DEFAULT_DATA


def rnd(x, step):
    return int(max(step, round(x / step) * step))


def linspace(lo, hi, n):
    if n <= 1 or hi <= lo:
        return [(lo + hi) / 2]
    return [lo + (hi - lo) * i / (n - 1) for i in range(n)]


def warn(code, message, impact="", fix="", workaround=""):
    return {"code": code, "message": message, "impact": impact, "fix": fix, "workaround": workaround}


def basket_of(scope, aov, min_spend, product_price):
    return product_price if scope == "product" else max(aov, min_spend)


def make_candidates(pb, k, aov, product_price, factor):
    vr = pb["voucher_rules"]
    cfg = k.design["candidates"]
    scope = vr["scope"]
    lo, hi = vr["effective_discount_pct"]
    pcts = linspace(lo, hi, cfg["pct_points"])
    if scope == "product":
        ratios = [None]
    else:
        ms = vr.get("min_spend", {})
        rlo = ms.get("min_ratio_to_aov", cfg["default_ratio_range"][0] if "max_ratio_to_aov" not in ms else ms["max_ratio_to_aov"] * 0.9)
        rhi = ms.get("max_ratio_to_aov", ms.get("min_ratio_to_aov", 1.0))
        ratios = [r * factor for r in linspace(rlo, rhi, cfg["ratio_points"])]
    out = []
    for vtype in vr["types"]:
        for ratio in ratios:
            for pct in pcts:
                if scope == "product":
                    min_spend, basket = 0, product_price
                else:
                    min_spend = rnd(aov * ratio, cfg["rounding"]["min_spend"])
                    basket = basket_of(scope, aov, min_spend, None)
                target = pct * basket
                if vtype == "fixed_amount":
                    amount = rnd(target, cfg["rounding"]["amount"])
                    c = {"voucher_type": vtype, "discount_amount": amount, "discount_pct": None, "cap_amount": None,
                         "effective_discount": amount}
                else:
                    cap = rnd(target, cfg["rounding"]["amount"])
                    dpct = int(min(70, max(5, round(pct * 1.3 * 100 / 5) * 5)))
                    c = {"voucher_type": vtype, "discount_amount": None, "discount_pct": dpct / 100, "cap_amount": cap,
                         "effective_discount": min(dpct / 100 * basket, cap)}
                c.update({"voucher_scope": scope, "min_spend": min_spend, "basket": basket,
                          "eff_pct": c["effective_discount"] / basket,
                          "ms_ratio": (min_spend / aov) if (scope == "bill" and aov) else 0.0})
                out.append(c)
    return out


def usage_limit(pb):
    ul = pb["voucher_rules"]["usage_limit_per_user"]
    return int(ul[0]) if isinstance(ul, list) else int(ul)


def duration_for(pb, days):
    lo, hi = pb["voucher_rules"]["duration_days"]
    return int(days) if days else int((lo + hi) // 2), (lo, hi)


def weights_for(pb, pref, k):
    w = dict(pb["scoring_weights"])
    for name, dv in k.design["preference_shift"].get(pref, {}).items():
        w[name] = max(0.0, w.get(name, 0) + dv)
    s = sum(w.values()) or 1
    return {n: v / s for n, v in w.items()}


def design(inp, preference="balanced", min_spend_factor=1.0, reach_by_option=None, data_dir=DEFAULT_DATA):
    k = bm.Knowledge()
    profile, ind_res = bm.build_profile(inp, data_dir, k)
    objective = profile["objective"]["code"]
    pb = k.pb[objective]
    vr = pb["voucher_rules"]
    scope = vr["scope"]
    industry = ind_res["industry"]
    scale = profile["merchant"]["scale"]["value"]
    budget = profile["budget"]["amount"]
    if not budget or budget <= 0:
        raise SystemExit("budget phải > 0")
    aov = profile["business"]["aov"]["value"]
    margin = profile["business"]["margin_pct"]["value"]
    gr = k.common["guardrails"]
    warnings = []

    product = (inp.get("products") or [None])[0]
    product_price = product["product_price"] if product else None
    if scope == "product":
        if not product_price:
            raise SystemExit("push_new_product cần products[0].product_price")
        margin = product.get("product_margin_pct") or margin
    if aov is None and scope == "bill":
        raise SystemExit("thiếu AOV và không có default ngành (industry=overall): hỏi người dùng AOV")
    if aov is None:
        aov = product_price
    peers = bm.peer_group(bm.load_campaigns(data_dir), industry, scale, objective, scope, k)
    if not margin:
        margin = 0.3
        warnings.append(warn("MARGIN_ASSUMED", "Không có margin, dùng 30% giả định", "Guardrail margin kém tin cậy",
                             "Nhập margin thật", "Giữ giả định và hạ confidence"))

    days, (dlo, dhi) = duration_for(pb, profile["budget"]["duration_days"])
    if not (dlo <= days <= dhi):
        warnings.append(warn("DURATION_OFF_PLAYBOOK", f"{days} ngày ngoài khoảng playbook {dlo}-{dhi} ngày",
                             "RR theo benchmark có thể lệch", "Chọn thời gian trong khoảng", "Giữ nguyên"))
    if not (gr["duration_days"]["min"] <= days <= gr["duration_days"]["max"]):
        raise SystemExit(f"duration_days phải trong {gr['duration_days']}")

    cands = make_candidates(pb, k, aov, product_price, min_spend_factor)
    util = k.design["budget"]["utilization_target"]
    pcfg = k.design["scoring"]
    w = weights_for(pb, preference, k)
    peer_rr = sorted(r["rr"] for r in peers["rows"]) or [0.2]
    p_hi = peer_rr[min(len(peer_rr) - 1, int(pcfg["rr_full_score_percentile"] * len(peer_rr)))]
    med_rr = bm.median(peer_rr) or 0.2
    med_eff = bm.median([r["eff"] for r in peers["rows"]]) or 1.0
    reach_by_option = reach_by_option or {}

    scored, dropped = [], []
    for c in cands:
        eff = c["effective_discount"]
        # guardrail cứng
        if eff > gr["max_effective_discount_vs_margin"] * margin * c["basket"]:
            dropped.append((c, "giảm thực tế vượt 80% margin/đơn"))
            continue
        if scope == "bill" and aov and c["min_spend"] / aov > gr["min_spend_max_ratio_to_aov"]:
            dropped.append((c, "min spend > 1,6 x AOV"))
            continue
        rr, n_band, band_note = bm.expected_rr(peers, c["eff_pct"], c["ms_ratio"], k)
        rr = min(max(rr or med_rr, 0.005), 0.95)
        stock = int(budget * util / (rr * eff))
        if stock < gr["min_stock"]:
            dropped.append((c, "stock < min_stock"))
            continue
        exp_redeem = stock * rr
        exp_cost = exp_redeem * eff
        utilization = exp_cost / budget
        lo_b, hi_b = pcfg["budget_fit_best"]
        budget_fit = 1.0 if lo_b <= utilization <= hi_b else max(0.0, 1 - abs(utilization - (lo_b + hi_b) / 2) / 0.5)
        # fit
        vt_rank = vr["types"].index(c["voucher_type"])
        type_score = max(0.0, 1 - 0.15 * vt_rank)
        plo, phi = vr["effective_discount_pct"]
        mid, half = (plo + phi) / 2, max((phi - plo) / 2, 1e-9)
        pct_score = max(0.0, 1 - abs(c["eff_pct"] - mid) / (2 * half))
        fit = 0.6 * type_score + 0.4 * pct_score
        exp_rr_score = min(1.0, rr / p_hi) if p_hi else 0.5
        cost_eff = max(0.0, min(1.0, 0.5 * (rr / eff) / (med_rr / med_eff)))
        headroom = 1 - eff / (gr["max_effective_discount_vs_margin"] * margin * c["basket"])
        stability = min(1.0, peers["n"] / peers["min_sample"]) * (0.85 ** peers["level_index"])
        risk = max(0.0, min(1.0, headroom)) * stability ** 0.5
        oid = f"{c['voucher_type']}|{c['min_spend']}|{round(c['eff_pct'], 3)}"
        reach = reach_by_option.get(oid, pcfg["reach_neutral"])
        parts = {"fit": fit, "expected_rr": exp_rr_score, "reach": reach, "cost_efficiency": cost_eff,
                 "budget_fit": budget_fit, "risk": risk}
        score = sum(w[n] * parts[n] for n in w)
        c.update({"_key": oid, "expected_rr": rr, "rr_basis": f"{band_note}, n={n_band}", "stock_full": stock,
                  "score": round(100 * score, 1), "score_parts": {n: round(v, 3) for n, v in parts.items()},
                  "liability_x_budget": round(stock * eff / budget, 2)})
        scored.append(c)
    if not scored:
        raise SystemExit("Không còn phương án nào qua guardrail; nới ngân sách / margin: " +
                         "; ".join(sorted({r for _, r in dropped})))
    scored.sort(key=lambda c: -c["score"])

    # chọn phụ: khác loại voucher hoặc khác mức giảm >= 4 điểm %
    primary = scored[0]
    secondary = next((c for c in scored[1:] if c["voucher_type"] != primary["voucher_type"]
                      or abs(c["eff_pct"] - primary["eff_pct"]) >= 0.04), scored[1] if len(scored) > 1 else None)

    def to_option(c, oid, role, share):
        b = budget * share
        stock = int(b * util / (c["expected_rr"] * c["effective_discount"]))
        redeems = stock * c["expected_rr"]
        o = {"option_id": oid, "role": role, "voucher_type": c["voucher_type"], "voucher_scope": c["voucher_scope"],
             "discount_pct": c["discount_pct"], "discount_amount": c["discount_amount"], "cap_amount": c["cap_amount"],
             "min_spend": c["min_spend"], "effective_discount": int(c["effective_discount"]),
             "effective_discount_pct": round(c["eff_pct"], 3), "vc_stock": stock,
             "expected_rr": round(c["expected_rr"], 4), "rr_basis": c["rr_basis"],
             "usage_limit_per_user": usage_limit(pb), "duration_days": days,
             "budget_share": share, "budget_vnd": int(b),
             "expected_redeems": int(redeems), "expected_cost_vnd": int(redeems * c["effective_discount"]),
             "gmv_per_cost": round(c["basket"] / c["effective_discount"], 2),
             "score": c["score"], "score_parts": c["score_parts"],
             "design_key": c["_key"],
             "eligibility": {k2: v for k2, v in pb["eligibility"].items() if k2 != "note"}}
        if scope == "product":
            o["product_price"] = product_price
        if objective == "offpeak_traffic":
            o["time_window"] = (profile["business"]["offpeak_hours"]["value"] or [None])[0]
        return o

    sp = k.design["budget"]["split"]
    prim = to_option(primary, "P", "primary", sp["primary"])
    sec = to_option(secondary, "S", "secondary", sp["secondary"]) if secondary else None
    alts = [to_option(c, chr(ord("A") + i), "alternative", 1.0) for i, c in enumerate(scored[:k.design["candidates"]["keep_options"]])]

    plan_opts = [prim] + ([sec] if sec else [])
    totals = {"redeems": sum(o["expected_redeems"] for o in plan_opts),
              "cost_vnd": sum(o["expected_cost_vnd"] for o in plan_opts),
              "gmv_vnd": int(sum(o["expected_redeems"] * (basket_of(scope, aov, o["min_spend"], product_price))
                                 for o in plan_opts)),
              "note": "gmv = số lượt x giá trị giỏ tối thiểu (ước lượng thận trọng); không phải doanh thu tăng thêm"}

    # confidence
    bench_conf = min(1.0, peers["n"] / peers["min_sample"]) * (0.8 ** peers["level_index"])
    if industry == "overall":
        bench_conf *= 0.6
    conf_score = 0.5 * profile["completeness"]["profile_confidence"] + 0.5 * bench_conf
    lv = k.common["confidence"]["levels"]
    level = "high" if conf_score >= lv["high"] else "medium" if conf_score >= lv["medium"] else "low"

    # cảnh báo
    if profile["business"]["aov"]["source"] == "industry_default" and scope == "bill":
        warnings.append(warn("AOV_DEFAULT", "Đang dùng AOV trung bình ngành", "Min spend có thể lệch so với quán",
                             "Nhập AOV thật", "Giữ default, confidence thấp hơn"))
    if scope == "bill" and prim["min_spend"] / aov > 1.5:
        warnings.append(warn("MIN_SPEND_HIGH", "Min spend / AOV > 1,5", "RR thấp", "Giảm min spend", ""))
    if not peers["rows"] or peers["n"] < peers["min_sample"]:
        warnings.append(warn("BENCHMARK_THIN", f"Peer group chỉ có n={peers['n']} (< {peers['min_sample']})",
                             "RR kém tin cậy", "Mở rộng ngành/quy mô", "Dùng kết quả với confidence thấp"))
    if peers["level_index"] > 0:
        warnings.append(warn("BENCHMARK_FALLBACK", f"Benchmark lấy ở tầng fallback {peers['level_index']} "
                             f"({'+'.join(peers['level']) or 'tất cả'})", "Ít sát merchant hơn", "", ""))
    if industry == "overall":
        warnings.append(warn("INDUSTRY_OVERALL", "Dùng benchmark tổng mọi ngành", "Confidence thấp",
                             "Xác nhận ngành gần nhất", "Giữ overall"))
    if dropped:
        warnings.append(warn("CANDIDATES_DROPPED", f"{len(dropped)} ứng viên bị loại bởi guardrail "
                             f"({'; '.join(sorted({r for _, r in dropped}))})", "", "", ""))
    if prim["vc_stock"] * prim["effective_discount"] > gr["max_liability_vs_budget"] * prim["budget_vnd"]:
        warnings.append(warn("LIABILITY_HIGH", "Nếu RR thực tế cao bất ngờ, chi phí tối đa vượt 2 x budget",
                             "Rủi ro vượt ngân sách", "Giới hạn stock/ngày", "Theo dõi replay"))
    if "reach" in w and not reach_by_option:
        warnings.append(warn("REACH_NOT_EVALUATED", "Chưa có reach từ suggest_target, điểm reach đặt trung tính",
                             "Xếp hạng chưa xét quy mô tệp", "Chạy suggest_target rồi truyền reach_by_option", ""))

    return {
        "plan_version_inputs": {"objective": objective, "industry": industry, "scale": scale, "budget_vnd": budget,
                                "days": days, "aov_vnd": aov, "margin_pct": margin, "preference": preference,
                                "min_spend_factor": min_spend_factor},
        "industry_resolution": ind_res,
        "profile": profile,
        "assumed_fields": profile["completeness"]["filled_by_default"],
        "input_completeness_pct": profile["completeness"]["input_completeness_pct"],
        "confidence": level, "confidence_score": round(conf_score, 3),
        "benchmark": bm.summary(peers, scale, k),
        "primary": prim, "secondary": sec, "options": alts, "totals": totals,
        "weights_used": {n: round(v, 3) for n, v in w.items()},
        "warnings": warnings,
        "source": "mock" if Path(data_dir) == DEFAULT_DATA else "custom",
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--preference", default="balanced", choices=["balanced", "roi", "growth"])
    ap.add_argument("--min-spend-factor", type=float, default=1.0)
    ap.add_argument("--reach")
    ap.add_argument("--data-dir", default=str(DEFAULT_DATA))
    ap.add_argument("--out")
    ap.add_argument("--s3-out")
    a = ap.parse_args()
    with open(a.input, encoding="utf-8") as f:
        inp = json.load(f)
    reach = json.load(open(a.reach, encoding="utf-8")) if a.reach else None
    out = design(inp, a.preference, a.min_spend_factor, reach, a.data_dir)
    if a.s3_out:
        opts = [out["primary"]] + ([out["secondary"]] if out["secondary"] else [])
        Path(a.s3_out).write_text(json.dumps({"objective": out["plan_version_inputs"]["objective"], "options": opts},
                                             ensure_ascii=False, indent=2), encoding="utf-8")
    txt = json.dumps(out, ensure_ascii=False, indent=2)
    if a.out:
        Path(a.out).write_text(txt, encoding="utf-8")
        print(f"ghi {a.out}")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        print(txt)


if __name__ == "__main__":
    main()
