"""
Chạy test S4 cho mọi case trong tests/cases/*.yaml.

Mỗi case dùng S1 profile + S3 options ở tests/fixtures/<id>/ (stand-in cho tới khi S1–S3 build xong).
Khi S1–S3 đã có output thật: đặt file vào cùng chỗ (hoặc sửa s4_run trong case) rồi chạy lại,
các kiểm tra S4 vẫn giữ nguyên → test nối S1 → S4.

Chạy:  python tests/run_s4_tests.py [--source mock|bq] [--case <id>]
Output từng case: tests/output/<id>.s4.json
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]


def check(spec, out):
    fails = []
    exp = spec["s4_expect"]
    segs = out["segments"]
    # invariants cho mọi case
    for r in out["options"]:
        t = r.get("targeting", {})
        for name, o in t.items():
            if o["expected_redeem"] > round(r["demand_expected_redeem_s3"]) + 1:
                fails.append(f"{r['option_id']}.{name}: expected_redeem > demand S3")
            if o["expected_redeem"] > o["capacity"] + 1:
                fails.append(f"{r['option_id']}.{name}: expected_redeem > capacity")
            if o["pool"] < 0 or not (0 <= o["reach_score"] <= 1):
                fails.append(f"{r['option_id']}.{name}: pool/reach_score ngoài miền")
        if t and not (t["narrow"]["pool"] <= t["broad"]["pool"] and t["recommended"]["pool"] <= t["broad"]["pool"]):
            fails.append(f"{r['option_id']}: narrow/recommended phải ≤ broad")
        if sorted(r.get("eligible_segments", [])) != sorted(exp["allowed_segments"]):
            fails.append(f"{r['option_id']}: eligible_segments {r.get('eligible_segments')} ≠ allowed {exp['allowed_segments']}")
        for name, o in t.items():
            zero = [d["segment"] for d in o.get("segment_detail", []) if d["pool"] == 0]
            if zero:
                fails.append(f"{r['option_id']}.{name}: chứa segment rỗng {zero}")
        if "recommended_segments" in exp and t and t["recommended"]["segments"] != exp["recommended_segments"]:
            fails.append(f"{r['option_id']}: recommended {t['recommended']['segments']} ≠ {exp['recommended_segments']}")
        for s in exp.get("excluded_segments", []):
            if t and s in t["broad"]["segments"]:
                fails.append(f"{r['option_id']}: segment bị loại '{s}' vẫn có trong tệp")
    codes = {w["code"] for w in out["warnings"]} | {w["code"] for r in out["options"] for w in r["warnings"]}
    for c in exp.get("warnings_include", []):
        if c not in codes:
            fails.append(f"thiếu warning {c} (có: {sorted(codes)})")
    for s in exp.get("segments_zero", []):
        if segs.get(s, 0) != 0:
            fails.append(f"segment {s} phải = 0, đang {segs.get(s)}")
    if "districts_equal" in exp and sorted(out["location"]["districts"] or []) != sorted(exp["districts_equal"]):
        fails.append(f"districts {out['location']['districts']} ≠ {exp['districts_equal']}")
    if sum(segs.values()) <= 0:
        fails.append("tổng pool = 0")
    return fails


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", choices=["mock", "bq"], default="mock")
    ap.add_argument("--case")
    args = ap.parse_args()
    outdir = ROOT / "tests" / "output"
    outdir.mkdir(exist_ok=True)
    total = failed = 0
    for f in sorted((ROOT / "tests" / "cases").glob("*.yaml")):
        spec = yaml.safe_load(open(f, encoding="utf-8"))
        if args.case and spec["id"] != args.case:
            continue
        total += 1
        run = spec["s4_run"]
        out_path = outdir / f"{spec['id']}.s4.json"
        cmd = [sys.executable, str(ROOT / "scripts" / "s4_target.py"),
               "--profile", str(ROOT / run["profile"]), "--options", str(ROOT / run["options"]),
               "--source", args.source, "--out", str(out_path)]
        if run.get("location"):
            cmd += ["--location", run["location"]]
        if run.get("ages"):
            cmd += ["--ages", run["ages"]]
        p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8")
        if p.returncode != 0:
            failed += 1
            print(f"FAIL {spec['id']}: script lỗi\n{p.stderr}")
            continue
        fails = check(spec, json.load(open(out_path, encoding="utf-8")))
        status = "PASS" if not fails else "FAIL"
        failed += bool(fails)
        print(f"{status} {spec['id']}  – {spec['why']}")
        for x in fails:
            print(f"     - {x}")
    print(f"\n{total - failed}/{total} case PASS")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
