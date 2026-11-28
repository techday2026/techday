"""Test S1-S3: scripts/benchmark.py + scripts/design_plan.py (mock) và nối S3 -> S4 -> replay.
Chạy: python tests/run_plan_tests.py"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import benchmark as bm  # noqa: E402
import design_plan as dp  # noqa: E402
import replay  # noqa: E402

FX = ROOT / "tests" / "fixtures" / "banh_mi_demo"
BM = json.load(open(FX / "plan_input.json", encoding="utf-8"))
fails = []


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + (f"  {detail}" if detail and not cond else ""))
    if not cond:
        fails.append(name)


k = bm.Knowledge()
# --- ngành
r = bm.resolve_industry("tiệm bánh mì", k)
check("bánh mì -> gợi ý fnb_restaurant (status suggested, có ứng viên thứ hai)",
      r["industry"] == "fnb_restaurant" and r["status"] == "suggested" and len(r["candidates"]) >= 2, r)
r = bm.resolve_industry("quán trà sữa", k)
check("trà sữa -> fnb_cafe_tea", r["industry"] == "fnb_cafe_tea")
r = bm.resolve_industry("xưởng in 3D", k)
check("ngành lạ -> overall", r["industry"] == "overall" and r["status"] == "overall")
check("mã ngành đúng -> exact", bm.resolve_industry("fashion", k)["status"] == "exact")

# --- profile
res = bm.get_industry_benchmark(BM)
p = res["profile"]
check("profile: AOV khai = declared", p["business"]["aov"]["source"] == "declared")
check("profile: repeat_rate lấy default ngành", p["business"]["repeat_rate_30d"]["source"] == "industry_default")
check("profile: có input_completeness_pct", 0 < p["completeness"]["input_completeness_pct"] < 100)
check("benchmark: loại campaign capped, n>0, RR trong (0,1)",
      res["benchmark"]["n_campaigns"] > 0 and 0 < res["benchmark"]["redeem_rate"] < 1)
res2 = bm.get_industry_benchmark(dict(BM, aov=None, margin_pct=None))
check("thiếu AOV/margin -> industry_default và completeness giảm",
      res2["profile"]["business"]["aov"]["source"] == "industry_default"
      and res2["profile"]["completeness"]["input_completeness_pct"] < p["completeness"]["input_completeness_pct"])
internal = bm.get_industry_benchmark({"merchant_id": "M00007", "objective": "retention_frequency", "budget": 5000000})
check("internal: merchant_id lấy industry/scale từ data, có customers",
      internal["profile"]["mode"] == "internal" and internal["profile"]["customers"]["active"]["source"] == "data")

# --- design_plan
plan = dp.design(BM)
gr = k.common["guardrails"]
aov, margin = 35000, 0.5
check("primary = 70% budget, secondary = 30%", plan["primary"]["budget_share"] == 0.7 and plan["secondary"]["budget_share"] == 0.3)
check("tổng budget primary+secondary = budget", plan["primary"]["budget_vnd"] + plan["secondary"]["budget_vnd"] == BM["budget"])
allopts = [plan["primary"], plan["secondary"]] + plan["options"]
check("mọi phương án qua guardrail margin 80%",
      all(o["effective_discount"] <= gr["max_effective_discount_vs_margin"] * margin * max(aov, o["min_spend"]) for o in allopts))
check("mọi phương án min_spend <= 1,6 x AOV", all(o["min_spend"] <= gr["min_spend_max_ratio_to_aov"] * aov for o in allopts))
check("stock >= min_stock", all(o["vc_stock"] >= gr["min_stock"] for o in allopts))
o = plan["primary"]
exp_stock = int(o["budget_vnd"] * 0.92 / (o["expected_rr"] * o["effective_discount"]))
check("stock đúng công thức max_stock (utilization 0,92)", abs(o["vc_stock"] - exp_stock) / exp_stock < 0.002, (o["vc_stock"], exp_stock))
check("chi phí dự kiến <= budget", plan["totals"]["cost_vnd"] <= BM["budget"])
check("điểm trong 0-100 và sắp xếp giảm dần",
      all(0 <= x["score"] <= 100 for x in plan["options"])
      and [x["score"] for x in plan["options"]] == sorted((x["score"] for x in plan["options"]), reverse=True))
check("trả confidence + weights chuẩn hóa = 1",
      plan["confidence"] in ("high", "medium", "low") and abs(sum(plan["weights_used"].values()) - 1) < 1e-6)
check("eligibility copy từ playbook",
      plan["primary"]["eligibility"]["include_buckets"] == k.pb["increase_aov"]["eligibility"]["include_buckets"])
again = dp.design(BM)
check("deterministic", again["primary"]["option_id"] == plan["primary"]["option_id"] and again["totals"] == plan["totals"])
roi = dp.design(BM, preference="roi")
growth = dp.design(BM, preference="growth")
check("preference đổi trọng số",
      roi["weights_used"] != growth["weights_used"]
      and roi["weights_used"]["cost_efficiency"] > growth["weights_used"]["cost_efficiency"])
f82 = dp.design(BM, min_spend_factor=0.82)
pb_aov = k.pb["increase_aov"]
c_hi = max(c["min_spend"] for c in dp.make_candidates(pb_aov, k, 35000, None, 1.0))
c_lo = max(c["min_spend"] for c in dp.make_candidates(pb_aov, k, 35000, None, 0.82))
check("min_spend_factor 0,82 hạ trần min spend của lưới ứng viên", c_lo < c_hi, (c_lo, c_hi))
check("min_spend_factor được ghi lại trong plan_version_inputs", f82["plan_version_inputs"]["min_spend_factor"] == 0.82
      and f82["primary"]["min_spend"] <= max(c["min_spend"] for c in dp.make_candidates(pb_aov, k, 35000, None, 0.82)))
half = dp.design(dict(BM, budget=BM["budget"] * 0.7))
check("what-if ngân sách -30% -> chi phí giảm", half["totals"]["cost_vnd"] < plan["totals"]["cost_vnd"])
ov = dp.design(dict(BM, industry="xưởng in 3D"))
check("ngành lạ -> overall, confidence thấp hơn, cảnh báo INDUSTRY_OVERALL",
      ov["industry_resolution"]["industry"] == "overall" and "INDUSTRY_OVERALL" in {w["code"] for w in ov["warnings"]}
      and ov["confidence_score"] < plan["confidence_score"])
key = plan["options"][0]["design_key"]
rr_plan = dp.design(BM, reach_by_option={key: 1.0})
check("reach_by_option bỏ cảnh báo REACH_NOT_EVALUATED", "REACH_NOT_EVALUATED" not in {w["code"] for w in rr_plan["warnings"]})
for badbudget in (0, -5):
    try:
        dp.design(dict(BM, budget=badbudget))
        check(f"budget {badbudget} phải báo lỗi", False)
    except SystemExit:
        check(f"budget {badbudget} phải báo lỗi", True)
for obj in k.pb:
    inp = dict(BM, objective=obj)
    if obj == "push_new_product":
        inp["products"] = [{"product_name": "Combo mới", "product_price": 40000, "product_margin_pct": 0.5}]
    try:
        pl = dp.design(inp)
        check(f"objective {obj} chạy được", pl["primary"]["vc_stock"] > 0)
    except SystemExit as e:
        check(f"objective {obj} chạy được", False, str(e))

# --- nối S3 -> S4 -> replay
with tempfile.TemporaryDirectory() as td:
    td = Path(td)
    s3 = td / "s3.json"
    s3.write_text(json.dumps({"objective": "increase_aov", "options": [plan["primary"], plan["secondary"]]},
                             ensure_ascii=False), encoding="utf-8")
    s1 = td / "s1.json"
    s1.write_text(json.dumps(plan["profile"], ensure_ascii=False), encoding="utf-8")
    out = td / "s4.json"
    pr = subprocess.run([sys.executable, str(ROOT / "scripts" / "s4_target.py"), "--profile", str(s1), "--options", str(s3),
                         "--location", "Hồ Chí Minh|Quận 1", "--out", str(out)], capture_output=True, text=True,
                        encoding="utf-8", env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    check("S3 output chạy được trong S4", pr.returncode == 0, pr.stderr[-300:])
    if pr.returncode == 0:
        s4 = json.load(open(out, encoding="utf-8"))
        check("S4 trả 3 phương án tệp cho mỗi option",
              all(set(o["targeting"]) == {"narrow", "recommended", "broad"} for o in s4["options"]))
rp = replay.run("REPLAY_BM_01", 7, ROOT / "mock_data" / "output")
check("replay khớp kế hoạch design_plan (forecast = totals.redeems)",
      rp["plan"]["forecast_redeems_total"] == plan["totals"]["redeems"],
      (rp["plan"]["forecast_redeems_total"], plan["totals"]["redeems"]))

print(f"\n{'OK' if not fails else 'FAILED: ' + ', '.join(fails)}")
sys.exit(1 if fails else 0)
