"""
Test tệp tự chọn (v3.1) của s4_target.py trên các fixture có sẵn.

Kiểm tra:
  1. Không truyền --custom-* thì output giữ nguyên như trước (không có targeting.custom).
  2. custom = mọi nhóm được phép + habit=all + không near_only  ==>  trùng broad (pool, capacity).
  3. habit=same ⊆ habit=all; near_only ⊆ không near_only (pool, capacity).
  4. expected_redeem ≤ min(capacity, demand).
  5. Chọn nhóm playbook loại trừ -> có CUSTOM_OUTSIDE_PLAYBOOK.

Chạy:  python tests/run_custom_target_tests.py
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIX = ROOT / "tests" / "fixtures"
CASES = ["acquisition_M00073", "winback_M00397", "retention_M00007", "offpeak_M00012", "push_new_product_external",
         "acquisition_external_thuduc"]
BUCKET = {"active": "active", "lapsed": "lapsed", "dormant": "dormant", "never_vertical": "never", "never_other": "never"}


def run(case, extra):
    with tempfile.TemporaryDirectory() as td:
        out = Path(td) / "s4.json"
        cmd = [sys.executable, str(ROOT / "scripts" / "s4_target.py"), "--profile", str(FIX / case / "s1_profile.json"),
               "--options", str(FIX / case / "s3_options.json"), "--out", str(out)] + extra
        p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
        if p.returncode:
            raise RuntimeError(p.stderr[-400:])
        return json.loads(out.read_text(encoding="utf-8"))


def main():
    fails, n = [], 0
    for case in CASES:
        if not (FIX / case).exists():
            continue
        base = run(case, [])
        for r in base["options"]:
            if "custom" in r.get("targeting", {}):
                fails.append(f"{case}: có custom khi không truyền --custom-*")
        for r in base["options"]:
            t = r.get("targeting") or {}
            if not t:
                continue
            rel = sorted({BUCKET[s] for s in r["eligible_segments"]})
            full = run(case, ["--custom-relations", ",".join(rel)])
            same = run(case, ["--custom-relations", ",".join(rel), "--custom-habit", "same"])
            near = run(case, ["--custom-relations", ",".join(rel), "--custom-near-only"])
            g = lambda o: next(x for x in o["options"] if x["option_id"] == r["option_id"])
            cf, cs, cn = g(full)["targeting"]["custom"], g(same)["targeting"]["custom"], g(near)["targeting"]["custom"]
            b = t["broad"]
            if (cf["pool"], round(cf["capacity"], 1)) != (b["pool"], round(b["capacity"], 1)):
                fails.append(f"{case}/{r['option_id']}: custom đầy đủ {cf['pool']},{cf['capacity']} ≠ broad {b['pool']},{b['capacity']}")
            if cs["pool"] > cf["pool"] or cs["capacity"] > cf["capacity"] + 0.1:
                fails.append(f"{case}/{r['option_id']}: habit=same lớn hơn all")
            if cn["pool"] > cf["pool"]:
                fails.append(f"{case}/{r['option_id']}: near_only lớn hơn")
            demand = r["demand_expected_redeem_s3"]
            for name, c in (("all", cf), ("same", cs), ("near", cn)):
                if c["expected_redeem"] > min(c["capacity"], demand) + 1:
                    fails.append(f"{case}/{r['option_id']}/{name}: expected_redeem vượt capacity/demand")
            n += 1
    # nhóm ngoài playbook: winback loại active
    if (FIX / "winback_M00397").exists():
        o = run("winback_M00397", ["--custom-relations", "active,lapsed"])
        codes = {w["code"] for r in o["options"] for w in r["warnings"]}
        if "CUSTOM_OUTSIDE_PLAYBOOK" not in codes:
            fails.append("winback + active: thiếu CUSTOM_OUTSIDE_PLAYBOOK")
        n += 1
    sys.stdout.reconfigure(encoding="utf-8")
    print(f"{n} kiểm tra, {len(fails)} lỗi")
    for f in fails:
        print("  FAIL", f)
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
