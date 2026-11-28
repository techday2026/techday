"""
Chạy cả luồng S1 -> S2 -> S3 -> S4 -> replay bằng một lệnh (kiểm tra / dựng demo / SWE đối chiếu số).

  python scripts/run_pipeline.py --input in.json --location "Hồ Chí Minh|Quận 1" [--through-day 7]
        [--preference balanced|roi|growth] [--campaign-id REPLAY_BM_01] [--out result.json]

Gọi trực tiếp các module (không qua subprocess), ghi JSON gộp.
"""
import argparse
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


def run(inp, location=None, through_day=7, preference="balanced", campaign_id="REPLAY_BM_01", min_spend_factor=1.0):
    bench = bm.get_industry_benchmark(inp)
    plan = dp.design(inp, preference=preference, min_spend_factor=min_spend_factor)
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        (td / "s1.json").write_text(json.dumps(plan["profile"], ensure_ascii=False), encoding="utf-8")
        opts = [plan["primary"]] + ([plan["secondary"]] if plan["secondary"] else [])
        (td / "s3.json").write_text(json.dumps({"objective": plan["plan_version_inputs"]["objective"], "options": opts},
                                               ensure_ascii=False), encoding="utf-8")
        cmd = [sys.executable, str(ROOT / "scripts" / "s4_target.py"), "--profile", str(td / "s1.json"),
               "--options", str(td / "s3.json"), "--out", str(td / "s4.json")]
        if location:
            cmd += ["--location", location]
        pr = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                            env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        if pr.returncode != 0:
            raise SystemExit("s4_target lỗi: " + pr.stderr[-500:])
        target = json.load(open(td / "s4.json", encoding="utf-8"))
    rp = replay.run(campaign_id, through_day, replay.DEFAULT_DIR) if campaign_id else None
    return {"benchmark": bench, "plan": plan, "target": target, "replay": rp}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--location")
    ap.add_argument("--through-day", type=int, default=7)
    ap.add_argument("--preference", default="balanced", choices=["balanced", "roi", "growth"])
    ap.add_argument("--campaign-id", default="REPLAY_BM_01")
    ap.add_argument("--min-spend-factor", type=float, default=1.0)
    ap.add_argument("--out")
    a = ap.parse_args()
    inp = json.load(open(a.input, encoding="utf-8"))
    res = run(inp, a.location, a.through_day, a.preference, a.campaign_id, a.min_spend_factor)
    txt = json.dumps(res, ensure_ascii=False, indent=2)
    if a.out:
        Path(a.out).write_text(txt, encoding="utf-8")
        print(f"ghi {a.out}")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        print(txt)


if __name__ == "__main__":
    main()
