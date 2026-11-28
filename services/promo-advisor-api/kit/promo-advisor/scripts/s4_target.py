"""
Skill 4 (Target) – tính pool, capacity, 3 phương án tệp cho từng phương án voucher của S3.

Input:
  --profile   JSON output S1 (schemas/merchant_profile.schema.json)
  --options   JSON output S3 (schemas/s3_options.schema.json)
  --location  "Tỉnh|Quận A;Quận B"  (tuỳ chọn; không có thì tra mock merchant_location, rồi fallback cả tỉnh)
  --ages      "[2]. 18 - 22 y/o,[3]. 23 - 26 y/o"   (tuỳ chọn)
  --gender    male|female                           (tuỳ chọn)
  --source    mock (mặc định) | bq
  --custom-relations  active,lapsed,dormant,never   (v3.1, tuỳ chọn: thêm tệp "custom" do người dùng tự chọn)
  --custom-habit      all | same                    (với never: same = chỉ người có thói quen cùng ngành)
  --custom-near-only                                (never_* chỉ lấy user có vị trí GPS)
  --out       file JSON output (schemas/s4_target_output.schema.json)

Mọi ngưỡng / hệ số đọc từ knowledge/target.yaml. Chỉ dùng thư viện chuẩn + pyyaml.

Ví dụ:
  python scripts/s4_target.py --profile tests/fixtures/winback_M00037/s1_profile.json \
      --options tests/fixtures/winback_M00037/s3_options.json --out out.json
"""
import argparse
import csv
import json
import math
import subprocess
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
KNOW = ROOT / "knowledge"


# ---------------------------------------------------------------------------
def load_yaml(p):
    with open(p, encoding="utf-8") as f:
        return yaml.safe_load(f)


def load_json(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def warn(ws, code, message, fix, impact="", workaround=""):
    ws.append({"code": code, "message": message, "impact": impact, "fix": fix, "workaround": workaround})


# ---------------------------------------------------------------------------
# Vị trí quán
# ---------------------------------------------------------------------------
def resolve_location(args, profile, cfg, ws):
    aliases = cfg.get("district_aliases", {})
    if args.location:
        city, _, ds = args.location.partition("|")
        districts = [d.strip() for d in ds.split(";") if d.strip()] or None
        source = "declared"
    else:
        mid = (profile.get("merchant") or {}).get("merchant_id")
        city, districts, source = None, None, None
        loc_file = ROOT / cfg["source"]["merchant_location_mock"]
        if mid and loc_file.exists():
            with open(loc_file, encoding="utf-8") as f:
                for r in csv.DictReader(f):
                    if r["merchant_id"] == mid:
                        city, districts, source = r["city"], [r["district"]], r["location_source"]
                        break
        if city is None:
            region = ((profile.get("merchant") or {}).get("region") or {}).get("value")
            city = cfg["region_to_city"].get(region)
            source = "region_fallback"
            warn(ws, "LOCATION_FALLBACK_CITY",
                 f"Không có quận của quán, đang lấy cả tỉnh {city}",
                 "Nhập quận của quán (--location 'Tỉnh|Quận')",
                 impact="Pool rộng hơn thực tế nhiều lần, capacity bị đánh giá cao",
                 workaround="Vẫn chạy được; coi phương án narrow là số sát thực tế nhất")
        if city is None:
            raise SystemExit("Không xác định được tỉnh của quán: cần --location hoặc merchant.region")
    if districts:
        expanded = []
        for d in districts:
            expanded.extend(aliases.get(d, [d]))
        if expanded != districts:
            warn(ws, "DISTRICT_MAPPED", f"Đã map {districts} → {expanded} (tên quận cũ trong view)",
                 "Người duyệt kiểm lại quận", impact="Pool lệch nếu map sai")
        districts = expanded
    return {"city": city, "districts": districts, "source": source}


# ---------------------------------------------------------------------------
# Thống kê khu vực
# ---------------------------------------------------------------------------
def area_stats_mock(loc, industry, cfg):
    f = ROOT / cfg["source"]["mock_file"]
    s = {"eligible": 0, "eligible_gps": 0, "vertical": 0, "snapshot_date": None}
    found = set()
    with open(f, encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if r["city"] != loc["city"]:
                continue
            if loc["districts"] and r["district"] not in loc["districts"]:
                continue
            found.add(r["district"])
            s["eligible"] += int(r["eligible"])
            s["eligible_gps"] += int(r["eligible_gps"])
            s["vertical"] += int(r[f"vert_{industry}"])
            s["snapshot_date"] = r["snapshot_date"]
    missing = [d for d in (loc["districts"] or []) if d not in found]
    return s, missing


def area_stats_bq(loc, industry, cfg):
    verts = ", ".join(f"'{v}'" for v in cfg["industry_verticals"][industry])
    city = loc["city"].replace("'", "")
    dfilter = ""
    if loc["districts"]:
        dfilter = "AND most_district_a60 IN (" + ", ".join("'" + d.replace("'", "") + "'" for d in loc["districts"]) + ")"
    sql = f"""
SELECT
  COUNT(*) AS eligible,
  COUNTIF(location_method = 'gps') AS eligible_gps,
  COUNTIF(EXISTS(SELECT 1 FROM UNNEST([most_newvertical_merchant, second_newvertical_merchant, third_newvertical_merchant]) x
                 WHERE x IN ({verts}))) AS vertical,
  CAST(MAX(creation_date) AS STRING) AS snapshot_date
FROM `{cfg['source']['user_profile_view']}`
WHERE {cfg['base_filter']['sql']}
  AND most_city_a60 = '{city}' {dfilter}
"""
    mb = str(cfg["source"]["bq"]["maximum_bytes_billed"])
    dry = subprocess.run("bq query --use_legacy_sql=false --dry_run", input=sql, text=True,
                         capture_output=True, shell=True, encoding="utf-8")
    if dry.returncode != 0:
        raise SystemExit(f"bq dry-run lỗi: {dry.stderr or dry.stdout}")
    print(dry.stdout.strip(), file=sys.stderr)
    run = subprocess.run(f"bq query --use_legacy_sql=false --format=json --maximum_bytes_billed={mb}",
                         input=sql, text=True, capture_output=True, shell=True, encoding="utf-8")
    if run.returncode != 0:
        raise SystemExit(f"bq lỗi: {run.stderr or run.stdout}")
    r = json.loads(run.stdout[run.stdout.index("["):])[0]
    return {k: (int(v) if k != "snapshot_date" else v) for k, v in r.items()}, []


# ---------------------------------------------------------------------------
def demographic_share(args, cfg, ws):
    share, applied = 1.0, {}
    ds = cfg["demographic_share"]
    if args.ages:
        ages = [a.strip() for a in args.ages.split(",") if a.strip()]
        bad = [a for a in ages if a not in ds["age_group"]]
        if bad:
            raise SystemExit(f"age_group không hợp lệ: {bad}. Hợp lệ: {list(ds['age_group'])}")
        share *= sum(ds["age_group"][a] for a in ages)
        applied["ages"] = ages
    if args.gender:
        share *= ds["gender"][args.gender]
        applied["gender"] = args.gender
    if applied:
        warn(ws, "DEMOGRAPHIC_ASSUMED_INDEPENDENT",
             f"Lọc demographic {applied} bằng share toàn quốc ({share:.3f}), giả định độc lập với quận/ngành",
             "Chạy --source bq với tiêu chí demographic trong SQL để có số đo trực tiếp",
             impact="Pool có thể lệch ±20–30% ở quận có cơ cấu tuổi khác trung bình")
    return share, applied


def build_segments(profile, area, demo, cfg, ws):
    cust = profile.get("customers") or {}
    existing = {}
    for b in ("active", "lapsed", "dormant"):
        v = (cust.get(b) or {}).get("value")
        existing[b] = int(round((v or 0) * demo))
    if all((cust.get(b) or {}).get("value") is None for b in ("active", "lapsed", "dormant")):
        warn(ws, "NO_CUSTOMER_DATA", "S1 không có số khách theo recency (thường gặp ở mode external)",
             "Merchant khai số khách, hoặc chạy mode internal",
             impact="Mất segment active/lapsed/dormant → objective winback/retention không tính được pool",
             workaround="Objective acquisition/push_new_product vẫn chạy được với segment never_*")
    area_elig = area["eligible"] * demo
    known = sum(existing.values())
    never = max(area_elig - known, 0)
    ratio = never / area_elig if area_elig else 0
    never_vertical = int(round(area["vertical"] * demo * ratio))
    segs = dict(existing)
    segs["never_vertical"] = never_vertical
    segs["never_other"] = int(round(never)) - never_vertical
    gps_share = area["eligible_gps"] / area["eligible"] if area["eligible"] else 0
    return segs, gps_share


def evaluate_set(names, segs, cfg, usage, gps_share, gps_for_never, cap_last=None):
    """cap_last: số user tối đa lấy từ segment cuối (lấy mẫu một phần) – None = lấy hết."""
    pool, cap = 0, 0.0
    detail = []
    for i, n in enumerate(names):
        p = segs[n]
        if gps_for_never and n.startswith("never"):
            p = int(round(p * gps_share))
        sampled = False
        if cap_last is not None and i == len(names) - 1 and cap_last < p:
            p, sampled = cap_last, True
        c = p * cfg["segments"][n]["take_rate"] * usage
        pool += p
        cap += c
        detail.append({"segment": n, "pool": p, "take_rate": cfg["segments"][n]["take_rate"],
                       "capacity": round(c, 1), "gps_only": bool(gps_for_never and n.startswith("never")),
                       "sampled": sampled, "segment_total": segs[n]})
    return pool, cap, detail


def run_option(opt, objective_pb, segs, gps_share, cfg, ws_global):
    ws = []
    elig = opt.get("eligibility") or objective_pb["eligibility"]
    inc = elig.get("include_buckets", [])
    exc = set(elig.get("exclude_buckets", []))
    allowed = []
    for b in inc:
        if b in exc:
            continue
        allowed += cfg["bucket_to_segments"][b]
    allowed = sorted(set(allowed), key=lambda n: cfg["segments"][n]["priority"])
    usage = opt.get("usage_limit_per_user") or 1
    if isinstance(usage, list):
        usage = max(usage)
    stock = opt["vc_stock"]
    demand = stock * opt["expected_rr"]
    disc = opt["effective_discount"]
    sel, gr = cfg["selection"], cfg["guardrails"]

    def pack(names, gps, cap_last=None):
        pool, cap, detail = evaluate_set(names, segs, cfg, usage, gps_share, gps, cap_last)
        er = min(demand, cap)
        return {
            "segments": names, "pool": pool, "capacity": round(cap, 1),
            "expected_redeem": int(round(er)), "expected_cost": int(round(er * disc)),
            "reach_score": round(min(1.0, cap / (demand * cfg["reach_score"]["full_score_ratio"])) if demand else 0, 3),
            "segment_detail": detail,
        }

    eligible_segments = list(allowed)
    allowed = [n for n in allowed if segs.get(n, 0) > 0]      # bỏ segment rỗng (vd external không có khách cũ)
    if not allowed:
        warn(ws, "NO_ELIGIBLE_SEGMENT", f"eligibility {elig} không còn segment nào có user",
             "Kiểm lại eligibility của S3 hoặc dữ liệu khách của S1",
             impact="Không tính được tệp cho phương án này")
        return {"option_id": opt["option_id"], "vc_stock": stock, "expected_rr": opt["expected_rr"],
                "demand_expected_redeem_s3": round(demand, 1), "eligible_segments": eligible_segments,
                "targeting": {}, "warnings": ws}

    narrow = pack(allowed[:1], sel.get("gps_only_for_narrow_never", False))
    broad = pack(allowed, False)
    # recommended: ít segment nhất theo priority; segment cuối chỉ lấy mẫu vừa đủ
    target_cap = sel["recommended_capacity_vs_demand"] * demand
    recommended = broad
    for k in range(1, len(allowed) + 1):
        _, cap_prev, _ = evaluate_set(allowed[:k - 1], segs, cfg, usage, gps_share, False)
        _, cap, _ = evaluate_set(allowed[:k], segs, cfg, usage, gps_share, False)
        if cap >= target_cap:
            last = allowed[k - 1]
            per_user = cfg["segments"][last]["take_rate"] * usage
            need = math.ceil((target_cap - cap_prev) / per_user) if per_user else None
            recommended = pack(allowed[:k], False, cap_last=need)
            break

    if recommended["pool"] < gr["min_pool"]:
        warn(ws, "POOL_TOO_NARROW", f"Pool đề xuất {recommended['pool']} < {gr['min_pool']}",
             "Nới sang quận lân cận (--location 'Tỉnh|Quận A;Quận B') hoặc bỏ lọc demographic",
             impact="Số đo dao động lớn, khó đạt KPI")
    if broad["capacity"] < gr["capacity_vs_demand_min"] * demand:
        max_stock = math.floor(broad["capacity"] / opt["expected_rr"]) if opt["expected_rr"] else 0
        warn(ws, "CAPACITY_LT_DEMAND",
             f"Cả tệp rộng nhất chỉ hấp thụ ~{broad['capacity']:.0f} lượt < expected redeem {demand:.0f}",
             f"Giảm stock xuống ≤ {max_stock} (S3) hoặc mở rộng khu vực",
             impact="Budget không tiêu hết; expected_redeem thật bị chặn bởi tệp",
             workaround="Dùng expected_redeem của S4 (đã chặn theo capacity) cho Brief")
    if broad["pool"] < gr["pool_vs_stock_min"] * stock:
        warn(ws, "POOL_LT_STOCK", f"Pool {broad['pool']} < stock {stock}",
             "Giảm stock hoặc mở rộng khu vực", impact="Phát không hết voucher")
    for o in (narrow, recommended, broad):
        for d in o["segment_detail"]:
            if 0 < d["pool"] < gr["min_segment_display"]:
                d["pool_display"] = f"<{gr['min_segment_display']}"

    return {"option_id": opt["option_id"], "vc_stock": stock, "expected_rr": opt["expected_rr"],
            "demand_expected_redeem_s3": round(demand, 1), "eligible_segments": eligible_segments,
            "targeting": {"narrow": narrow, "recommended": recommended, "broad": broad},
            "warnings": ws}



# ---------------------------------------------------------------------------
# Tệp tự chọn (v3.1): người dùng chọn quan hệ với quán, thói quen, chỉ người gần quán
# Cùng công thức evaluate_set; không thay đổi narrow / recommended / broad.
# ---------------------------------------------------------------------------
CUSTOM_RELATIONS = ("active", "lapsed", "dormant", "never")


def parse_custom(args):
    if not args.custom_relations:
        return None
    rel = [r.strip() for r in args.custom_relations.split(",") if r.strip()]
    bad = [r for r in rel if r not in CUSTOM_RELATIONS]
    if bad:
        raise SystemExit(f"--custom-relations không hợp lệ: {bad}. Hợp lệ: {list(CUSTOM_RELATIONS)}")
    return {"relations": rel, "habit": args.custom_habit, "near_only": bool(args.custom_near_only)}


def custom_segments(dims, cfg):
    names = []
    for r in dims["relations"]:
        if r == "never":
            names += ["never_vertical"] if dims["habit"] == "same" else ["never_vertical", "never_other"]
        else:
            names.append(r)
    return sorted(set(names), key=lambda n: cfg["segments"][n]["priority"])


def run_custom(opt, objective_pb, segs, gps_share, cfg, dims):
    ws = []
    elig = opt.get("eligibility") or objective_pb["eligibility"]
    outside = [r for r in dims["relations"] if r in set(elig.get("exclude_buckets", []))]
    if outside:
        warn(ws, "CUSTOM_OUTSIDE_PLAYBOOK", f"Tệp tự chọn có nhóm playbook không khuyến nghị: {outside}",
             "Bỏ các nhóm này hoặc đổi mục tiêu",
             impact="Voucher có thể đi tới người không đúng mục tiêu (vd giảm giá cho khách vốn đã mua)")
    names = [n for n in custom_segments(dims, cfg) if segs.get(n, 0) > 0]
    usage = opt.get("usage_limit_per_user") or 1
    if isinstance(usage, list):
        usage = max(usage)
    demand = opt["vc_stock"] * opt["expected_rr"]
    pool, cap, detail = evaluate_set(names, segs, cfg, usage, gps_share, dims["near_only"])
    er = min(demand, cap)
    out = {"segments": names, "pool": pool, "capacity": round(cap, 1),
           "expected_redeem": int(round(er)), "expected_cost": int(round(er * opt["effective_discount"])),
           "reach_score": round(min(1.0, cap / (demand * cfg["reach_score"]["full_score_ratio"])) if demand else 0, 3),
           "segment_detail": detail}
    gr = cfg["guardrails"]
    if not names:
        warn(ws, "CUSTOM_EMPTY", "Tệp tự chọn không còn nhóm nào có người", "Chọn thêm nhóm khách",
             impact="Không phát được voucher")
    elif cap < gr["capacity_vs_demand_min"] * demand:
        max_stock = math.floor(cap / opt["expected_rr"]) if opt["expected_rr"] else 0
        warn(ws, "CUSTOM_CAPACITY_LT_DEMAND",
             f"Tệp tự chọn chỉ hấp thụ ~{cap:.0f} lượt < expected redeem {demand:.0f}",
             f"Mở rộng tệp hoặc giảm stock xuống ≤ {max_stock}",
             impact="Ngân sách không tiêu hết")
    if names and pool < gr["min_pool"]:
        warn(ws, "CUSTOM_POOL_TOO_NARROW", f"Tệp tự chọn {pool} < {gr['min_pool']}", "Nới khu vực hoặc bộ lọc",
             impact="Số đo dao động lớn")
    for d in detail:
        if 0 < d["pool"] < gr["min_segment_display"]:
            d["pool_display"] = f"<{gr['min_segment_display']}"
    return out, ws

# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--profile", required=True)
    ap.add_argument("--options", required=True)
    ap.add_argument("--location")
    ap.add_argument("--ages")
    ap.add_argument("--gender", choices=["male", "female"])
    ap.add_argument("--source", choices=["mock", "bq"], default="mock")
    ap.add_argument("--custom-relations", help="v3.1 tệp tự chọn: active,lapsed,dormant,never")
    ap.add_argument("--custom-habit", choices=["all", "same"], default="all",
                    help="với never: all = mọi người chưa mua, same = chỉ người có thói quen cùng ngành")
    ap.add_argument("--custom-near-only", action="store_true", help="never_* chỉ lấy user có vị trí GPS")
    ap.add_argument("--out")
    args = ap.parse_args()

    cfg = load_yaml(KNOW / "target.yaml")
    profile = load_json(args.profile)
    s3 = load_json(args.options)
    obj_code = profile["objective"]["code"]
    pb = {"eligibility": None}
    pb_file = KNOW / "objectives" / f"{obj_code}.yaml"
    if pb_file.exists():                     # chỉ cần khi S3 không gửi eligibility
        pb = load_yaml(pb_file)
    elif any(not o.get("eligibility") for o in s3["options"]):
        raise SystemExit(f"Phương án S3 thiếu eligibility và không tìm thấy {pb_file}. "
                         "Thêm eligibility vào s3_options.json, hoặc đặt S4 vào trong kit mpa/ (có knowledge/objectives/).")
    industry = profile["merchant"]["industry"]["value"]

    ws = []
    for c in cfg.get("warnings_always", []):
        if c == "CONSENT_UNVERIFIED":
            warn(ws, c, "Đang lọc is_consent = TRUE nhưng chưa xác nhận nghĩa của cột",
                 "Xác nhận với owner view USER_PROFILE", impact="Pool có thể lệch tới ~29%",
                 workaround="Chạy tiếp; ghi chú trong Brief")
    loc = resolve_location(args, profile, cfg, ws)
    if args.source == "bq":
        area, missing = area_stats_bq(loc, industry, cfg)
    else:
        area, missing = area_stats_mock(loc, industry, cfg)
        warn(ws, "MOCK_SOURCE", "Số khu vực lấy từ aggregate theo quận (snapshot), không query trực tiếp",
             "Chạy --source bq trước khi duyệt thật", impact="Không lọc được tổ hợp tiêu chí chính xác")
    if missing:
        warn(ws, "DISTRICT_NOT_FOUND", f"Không thấy quận {missing} trong data",
             "Kiểm tên quận theo địa giới cũ", impact="Pool thiếu phần quận này")
    demo, demo_applied = demographic_share(args, cfg, ws)
    segs, gps_share = build_segments(profile, area, demo, cfg, ws)

    results = [run_option(o, pb, segs, gps_share, cfg, ws) for o in s3["options"]]
    custom = parse_custom(args)
    if custom:
        for r, o in zip(results, s3["options"]):
            cset, cws = run_custom(o, pb, segs, gps_share, cfg, custom)
            r.setdefault("targeting", {})["custom"] = cset
            r["warnings"] += cws

    out = {
        "step": "s4_target",
        "generated_at": datetime.now(timezone(timedelta(hours=7))).isoformat(timespec="seconds"),
        "merchant_id": profile["merchant"].get("merchant_id"),
        "objective": obj_code,
        "industry": industry,
        "estimate_source": args.source,
        "snapshot_date": area.get("snapshot_date"),
        "location": loc,
        "demographic": demo_applied or None,
        "custom_dims": custom,
        "area": {"eligible": area["eligible"], "eligible_gps": area["eligible_gps"],
                 "vertical": area["vertical"], "verticals": cfg["industry_verticals"][industry]},
        "segments": segs,
        "options": results,
        "warnings": ws,
        "assumptions": [
            "take_rate theo segment là giả định (knowledge/target.yaml)",
            "khách của quán (active/lapsed/dormant) giả định nằm trong khu vực quán",
            "never = user eligible khu vực − khách đã biết của quán",
        ],
    }
    txt = json.dumps(out, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(txt, encoding="utf-8")
    print_summary(out)
    if not args.out:
        print(txt)


def print_summary(out):
    p = lambda *a: print(*a, file=sys.stderr)
    loc = out["location"]
    p(f"\n[S4] {out['merchant_id']} | {out['objective']} | {loc['city']} {loc['districts'] or '(cả tỉnh)'} | source={out['estimate_source']}")
    p("Segments: " + ", ".join(f"{k}={v:,}" for k, v in out["segments"].items()))
    for r in out["options"]:
        p(f"  Option {r['option_id']}: stock={r.get('vc_stock')} demand={r.get('demand_expected_redeem_s3')}")
        for name, o in r.get("targeting", {}).items():
            p(f"    {name:<12} pool={o['pool']:>9,} cap={o['capacity']:>9,.0f} redeem={o['expected_redeem']:>7,} cost={o['expected_cost']:>12,} {'+'.join(o['segments'])}")
        for w in r["warnings"]:
            p(f"    ! {w['code']}: {w['message']}")
    for w in out["warnings"]:
        p(f"  ! {w['code']}: {w['message']}")


if __name__ == "__main__":
    main()
