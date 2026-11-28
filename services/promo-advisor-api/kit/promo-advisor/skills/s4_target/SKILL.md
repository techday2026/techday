---
name: mpa-s4-target
description: Skill 4 "Target" của Merchant Promotion Advisor - nhận profile merchant (S1) và các phương án voucher (S3), áp eligibility của playbook để tính pool khách theo segment (active / lapsed / dormant của quán + user MoMo quanh quán chưa từng mua, tách theo thói quen ngành và demographic từ view USER_PROFILE), tính capacity, expected redeem đã chặn theo tệp, reach_score, 3 phương án tệp narrow / recommended / broad và cảnh báo (pool hẹp, tệp không hấp thụ hết stock, pool < stock). Dùng khi chạy flow S1 Profile → S2 Benchmark → S3 Voucher → S4 Target → S5 Brief, hoặc khi được hỏi "phát voucher cho ai", "tệp bao nhiêu người", "pool size", "expected redeem theo tệp" cho một campaign merchant.
---

# S4 Target

## Vai trò trong flow

```
S1 Profile ──> S2 Benchmark ──> S3 Voucher ──> S4 Target ──> S5 Brief ──> tool 4 (campaign draft)
 profile.json                    s3_options.json   s4_target.json
```

S3 quyết định **voucher và stock** (expected_redeem = stock × expected_rr, theo `knowledge/common.yaml`).
S4 trả lời: **tệp nào hấp thụ được số lượt đó**, và nếu không hấp thụ được thì báo lại S3 giảm stock.

## Input / output

| | File | Schema |
|---|---|---|
| Input | Profile S1 | `schemas/merchant_profile.schema.json` |
| Input | Phương án voucher S3 | `schemas/s3_options.schema.json` |
| Input tuỳ chọn | Vị trí quán, tuổi, giới tính mục tiêu | tham số `--location`, `--ages`, `--gender` |
| Output | Target | `schemas/s4_target_output.schema.json` |

Thiếu input không chặn flow: script dùng fallback và ghi warning (xem bảng cảnh báo).

## Cách chạy

```bash
python scripts/s4_target.py --profile <s1.json> --options <s3.json> \
    [--location "Hồ Chí Minh|Quận 3"] [--ages "[2]. 18 - 22 y/o,[3]. 23 - 26 y/o"] [--gender female] \
    [--custom-relations never --custom-habit same --custom-near-only] \
    [--source mock|bq] --out <s4.json>
```

- `--source mock` (mặc định): đọc `mock_data/output/user_profile_district_agg.csv`, aggregate **thật** theo quận của 4 tỉnh (HCM, Hà Nội, Đà Nẵng, Khánh Hòa), snapshot 2026-11-25. Không cần quyền BigQuery.
- `--source bq`: query trực tiếp `momovn-user-profile.USER_PROFILE.V_USER_PROFILE`. Script luôn dry-run trước và chạy với `--maximum_bytes_billed` (5 GB), mỗi lần khoảng 2,4 GB. Cần quyền đọc view.

Không có `--location`: tra `mock_data/output/merchant_location.csv` theo merchant_id. Không có nữa thì lấy cả tỉnh theo `region` và cảnh báo `LOCATION_FALLBACK_CITY`.

## Logic

Mọi ngưỡng và hệ số nằm ở `knowledge/target.yaml`; không hardcode trong code.

1. **User eligible của khu vực**: `base_filter` (end user, active, chưa xoá, không phải nhân viên, A30, `is_consent`, ≥ 18 tuổi) + quận của quán (tên quận **cũ**, xem `district_aliases`).
2. **Segment**:
   - `active`, `lapsed`, `dormant`: số khách của quán, lấy từ `profile.customers` (S1).
   - `never` = eligible khu vực − khách đã biết của quán, tách thành:
     - `never_vertical`: user có ngành của merchant trong top 3 ngành (`industry_verticals`).
     - `never_other`: phần còn lại.
   - Lọc tuổi/giới: nhân share toàn quốc (`demographic_share`), giả định độc lập.
3. **Eligibility**: lấy `eligibility.include_buckets` của phương án S3; nếu S3 không có thì lấy từ playbook. Bucket `never` tương ứng `never_vertical` + `never_other`. Segment rỗng bị bỏ.
4. **Capacity** = Σ pool × `take_rate` × `usage_limit_per_user`. `take_rate` là giả định, cần hiệu chỉnh.
5. **3 phương án tệp**:
   - `narrow`: segment ưu tiên nhất (never_* chỉ lấy user có vị trí GPS).
   - `recommended`: ít segment nhất (theo `priority`) đủ capacity ≥ 1,2 × demand. Segment cuối chỉ **lấy mẫu vừa đủ** (`sampled: true`).
   - `broad`: mọi segment hợp lệ.
6. **expected_redeem** = min(demand của S3, capacity). `reach_score` trả lại S3 làm thành phần điểm `reach`.
7. **Tệp tự chọn (v3.1, tuỳ chọn)**: khi có `--custom-relations`, mỗi phương án có thêm `targeting.custom` (cùng schema `target_set`), output có `custom_dims`.
   - `--custom-relations active,lapsed,dormant,never`: nhóm theo quan hệ với quán; `never` = `never_vertical` + `never_other`.
   - `--custom-habit same`: với `never`, chỉ lấy `never_vertical` (có thói quen cùng ngành). `all` (mặc định) lấy cả hai.
   - `--custom-near-only`: `never_*` chỉ lấy user có vị trí GPS (giống `narrow`).
   - Tuổi/giới/khu vực dùng lại `--ages`, `--gender`, `--location` ("Tỉnh|Quận A;Quận B").
   - Không thay đổi narrow / recommended / broad. Custom chọn đủ mọi nhóm được phép + `habit=all` thì trùng `broad` (`tests/run_custom_target_tests.py`).

## Cảnh báo

Mỗi warning có `code / message / impact / fix / workaround`. Không warning nào chặn flow.

| Code | Khi nào | Việc tiếp theo |
|---|---|---|
| CAPACITY_LT_DEMAND | Tệp rộng nhất không hấp thụ hết expected redeem của S3 | S3 giảm stock tới mức `fix` gợi ý |
| POOL_LT_STOCK | Pool < stock (warning của playbook) | Giảm stock hoặc mở rộng khu vực |
| POOL_TOO_NARROW | Pool đề xuất < 1.000 | Thêm quận lân cận, bỏ lọc demographic |
| NO_CUSTOMER_DATA | S1 không có số khách theo recency | winback/retention không tính được; acquisition vẫn chạy |
| LOCATION_FALLBACK_CITY | Không có quận của quán | Nhập `--location` |
| DISTRICT_MAPPED / DISTRICT_NOT_FOUND | Tên quận mới, hoặc không có trong data | Người duyệt kiểm map |
| DEMOGRAPHIC_ASSUMED_INDEPENDENT | Có lọc tuổi/giới ở mode mock | Chạy `--source bq` để có số đo trực tiếp |
| CONSENT_UNVERIFIED | Luôn bật | Xác nhận nghĩa `is_consent` với owner view |
| MOCK_SOURCE | `--source mock` | Chạy bq trước khi duyệt thật |
| CUSTOM_CAPACITY_LT_DEMAND | Tệp tự chọn không hấp thụ hết expected redeem | Mở rộng tệp hoặc giảm stock |
| CUSTOM_POOL_TOO_NARROW | Tệp tự chọn < 1.000 người | Nới khu vực / bộ lọc |
| CUSTOM_OUTSIDE_PLAYBOOK | Tệp tự chọn có nhóm playbook loại trừ (vd winback + khách đang mua) | Bỏ nhóm đó hoặc đổi mục tiêu |
| CUSTOM_EMPTY | Tệp tự chọn không còn nhóm nào có người | Chọn thêm nhóm |

## Trình bày cho người dùng

Theo mục "Cách trình bày" của `SKILL.md` gốc và `knowledge/ui_copy.yaml` (v3.1):

- Chế độ Chủ quán: một câu kết luận (nhắm tới khoảng bao nhiêu người, dự kiến bao nhiêu lượt dùng) + bước tiếp theo. Panel hiện gợi ý theo 6 tiêu chí, 2 lựa chọn nhanh (Ít người, chắc khách / Nhiều người, phủ rộng), bộ tự chọn và thanh "Quá ít — Vừa — Quá rộng" (capacity / demand). Không dùng tên segment hay mã cảnh báo.
- Chế độ Nội bộ: bảng phương án | segment | pool | capacity | redeem | cost; bảng cảnh báo; nguồn số (mock/bq, snapshot_date) và giả định.

Chỉ trả số tổng hợp. Segment < 100 hiển thị "<100". Không xuất danh sách agent_id: tệp thật do tool 4 tạo sau khi duyệt.

## Tài liệu tham khảo

- `references/profile-facts.md`: số đo và 8 gotcha của view USER_PROFILE (tên quận cũ, F&B hiếm trong top ngành, consent…).
- `references/column-contract.md`: cột được dùng, cột PII bị cấm, cột view không có.
- `references/queries/`: query gốc đã chạy để đo.
