# Merchant Promotion Advisor – S4 Target (gói riêng)

Gói riêng cho **Skill 4 Target**, tách khỏi kit S1–S3. Chạy được độc lập. Cấu trúc thư mục trùng với kit `mpa/` nên có thể chép đè vào kit để chạy chung S1 → S4.

```
knowledge/target.yaml                  base filter, ngành → vertical, segment + take_rate, guardrail
schemas/
  s3_options.schema.json               input: output S3 → S4
  s4_target_output.schema.json         output: S4 → S5 Brief / tool 4
skills/s4_target/
  SKILL.md                             logic, cảnh báo, cách trình bày
  references/profile-facts.md          số đo + 8 gotcha của view USER_PROFILE
  references/column-contract.md        cột được dùng / cột PII bị cấm / cột view không có
  references/queries/*.sql             query gốc đã chạy để đo
scripts/s4_target.py                   tính pool / capacity / 3 phương án tệp (mock hoặc BigQuery)
mock_data/
  output/user_profile_district_agg.csv aggregate THẬT theo quận (HCM, HN, ĐN, Khánh Hòa), snapshot 2026-11-25
  output/merchant_location.csv         mock: quận của 400 merchant trong mock S1–S3
  generate_target_mock.py              sinh lại merchant_location.csv (cần dim_merchant.csv của kit S1–S3)
tests/
  cases/*.yaml                         6 case: input S1, kỳ vọng S1, kỳ vọng S4
  fixtures/<case>/                     s1_profile.json + s3_options.json (stand-in cho S1–S3)
  run_s4_tests.py
```

## Input / output

| | Nguồn | Schema |
|---|---|---|
| Input | Output S1 | `merchant_profile.schema.json` (trong kit S1–S3) |
| Input | Output S3: các phương án voucher, có `vc_stock`, `expected_rr`, `effective_discount`, `eligibility` | `schemas/s3_options.schema.json` |
| Output | Pool theo segment, 3 phương án tệp, expected redeem đã chặn theo tệp, `reach_score`, cảnh báo | `schemas/s4_target_output.schema.json` |

## Chạy

Cần Python 3.10+ và `pyyaml`.

```bash
python tests/run_s4_tests.py                 # 6 case, mock, không cần BigQuery
python tests/run_s4_tests.py --source bq     # query view thật (cần quyền đọc, ~2,4 GB/case)

python scripts/s4_target.py --profile <s1.json> --options <s3.json> \
    [--location "Hồ Chí Minh|Quận 3"] [--ages "[2]. 18 - 22 y/o"] [--gender female] \
    [--source mock|bq] --out <s4.json>
```

## Chạy riêng vs gộp vào kit S1–S3

| | Riêng (gói này) | Gộp (chép đè vào `mpa/`) |
|---|---|---|
| `eligibility` | Bắt buộc có trong mỗi phương án S3 | Thiếu thì lấy từ `knowledge/objectives/<objective>.yaml` |
| `generate_target_mock.py` | Không chạy được (thiếu `dim_merchant.csv`); dùng `merchant_location.csv` có sẵn | Chạy được |
| Test | `run_s4_tests.py` dùng fixture có sẵn | Thay fixture bằng output thật của S1, S3 để test nối |

Không file nào của gói này trùng tên với file của kit S1–S3, nên chép đè không ghi mất gì.

## Test nối S1 → S4

Mỗi `tests/cases/<id>.yaml` có `s1_input`, `s1_expect`, `s4_run`, `s4_expect`. Khi S1–S3 build xong:
1. Chạy S1 với `s1_input`, so với `s1_expect`, ghi output vào `tests/fixtures/<id>/s1_profile.json`.
2. Chạy S2 → S3, ghi output vào `tests/fixtures/<id>/s3_options.json`.
3. Chạy `python tests/run_s4_tests.py`.

| Case | Kiểm điều gì |
|---|---|
| `winback_M00397` | 2.363 khách lapsed không hấp thụ hết budget 30tr → `CAPACITY_LT_DEMAND` |
| `acquisition_M00073` | Loại active/lapsed; ưu tiên user quanh quán có thói quen cafe/trà sữa; lấy mẫu một phần |
| `retention_M00007` | 210 khách active → `POOL_TOO_NARROW`, cảnh báo không chặn |
| `offpeak_M00012` | Mọi bucket hợp lệ; active + lapsed đã đủ |
| `push_new_product_external` | External, không có khách cũ, lọc tuổi 18–26 |
| `acquisition_external_thuduc` | "Thành phố Thủ Đức" map sang 3 quận cũ |

## Số thật vs giả định

| Loại | Ở đâu |
|---|---|
| Đo thật (snapshot 2026-11-25) | `user_profile_district_agg.csv`, `demographic_share` trong `target.yaml`, `profile-facts.md` |
| Giả định cần hiệu chỉnh | `segments.*.take_rate`, ngưỡng `guardrails`, `industry_verticals` (beauty_spa là proxy yếu) |
| Mock | `merchant_location.csv` |

## Còn mở
1. Hiệu chỉnh `take_rate` bằng `user_redeem / vc_delivery` theo segment khi có data.
2. Xác nhận nghĩa cột `is_consent` với owner view USER_PROFILE (hiện luôn có warning `CONSENT_UNVERIFIED`).
3. Mock chỉ có 4 tỉnh; region `OTHER` map về Khánh Hòa.
