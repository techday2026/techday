"""
Sinh mock cho Skill 4 (Target): gán quận cho từng merchant trong dim_merchant.

- Không đụng tới 5 bảng mock của S1–S3.
- user_profile_district_agg.csv KHÔNG sinh ở đây: đó là aggregate thật theo quận
  (snapshot 2026-11-25, query skills/s4_target/references/queries/q5_district_agg.sql).
- Quận được chọn ngẫu nhiên có trọng số theo số user eligible của quận, trong
  tỉnh tương ứng với region (knowledge/target.yaml: region_to_city).

Chạy:  python generate_target_mock.py --seed 42
Chỉ dùng thư viện chuẩn + pyyaml.
"""
import argparse
import csv
import random
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(__file__).resolve().parent / "output"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()
    rng = random.Random(args.seed)

    target = yaml.safe_load(open(ROOT / "knowledge" / "target.yaml", encoding="utf-8"))
    r2c = target["region_to_city"]

    districts = {}
    with open(OUT / "user_profile_district_agg.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            districts.setdefault(r["city"], []).append((r["district"], int(r["eligible"])))

    rows = []
    with open(OUT / "dim_merchant.csv", encoding="utf-8") as f:
        for m in csv.DictReader(f):
            city = r2c[m["region"]]
            names, weights = zip(*districts[city])
            rows.append({
                "merchant_id": m["merchant_id"],
                "city": city,
                "district": rng.choices(names, weights=weights, k=1)[0],
                "location_source": "mock",
            })

    with open(OUT / "merchant_location.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=rows[0].keys(), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    print(f"merchant_location.csv: {len(rows)} merchant")


if __name__ == "__main__":
    main()
