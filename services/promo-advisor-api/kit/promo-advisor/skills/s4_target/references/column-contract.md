# Column contract

Nguồn data duy nhất của bước 4: `momovn-user-profile.USER_PROFILE.V_USER_PROFILE` (VIEW, 97 cột, 1 dòng / agent_id).

Schema đọc bằng `bq show` ngày 2026-11-26. Giá trị và tỷ lệ null đo bằng query ở `queries/` (xem `profile-facts.md`).

## Cột được phép dùng (mapping)

| Tên chuẩn trong skill | Tên thật | Kiểu | Lớp | Giá trị thực tế | Ghi chú |
|---|---|---|---|---|---|
| agent_id | `agent_id` | INTEGER | key | 116,6 tr dòng, không trùng | Chỉ dùng trong COUNT, không SELECT ra ngoài |
| snapshot_date | `creation_date` | DATE | key | 1 giá trị duy nhất (2026-11-25) | View chỉ giữ snapshot mới nhất, không có lịch sử |
| is_end_user | `is_end_user` | BOOL | exclusion | | |
| is_active | `is_active` | BOOL | exclusion | | Trạng thái tài khoản |
| is_deleted | `is_deleted` | BOOL | exclusion | | |
| is_employee | `is_momo_employee` | BOOL | exclusion | | |
| is_active_30d | `is_a30_user` | BOOL | activity | 13,3 tr trong base | Lớp active chính |
| last_login | `last_login` | DATE | activity | | |
| last_trans | `last_trans` | DATETIME | activity | | |
| marketing_consent | `is_consent` | BOOL | exclusion | 9,39 tr / 13,3 tr A30 | **Chưa rõ consent cho mục đích gì**, xem profile-facts |
| is_kyc | `is_kyc` | BOOL | exclusion | | |
| age_group | `age_group` | STRING | demographic | `[1]. <18 y/o` … `[7]. >40 y/o`, 0 null | Có prefix `[n]. `; lọc bằng đúng chuỗi |
| age | `age` | INTEGER | demographic | | Dùng khi cần khoảng tuổi khác nhóm có sẵn |
| gender | `gender` | STRING | demographic | `male` / `female` / `unknown` | `unknown` ~9% A30 |
| device_os | `device_os` | STRING | demographic | `IOS` / `ANDROID` | Proxy thu nhập yếu, chỉ dùng khi merchant yêu cầu |
| most_city_a60 | `most_city_a60` | STRING | location | 63 tỉnh, null 2% A30 | |
| most_district_a60 | `most_district_a60` | STRING | location | 970 quận/huyện | **Tên quận cũ**, xem profile-facts |
| most_ward_a60 | `most_ward_a60` | STRING | location | 13.220 phường/xã | |
| most_region | `most_region` | STRING | location | 8 vùng | |
| most_group_region_vn | `most_group_region_vn` | STRING | location | Nam bộ / Bắc bộ / Trung bộ | |
| location_method | `location_method` | STRING | location | `gps` 57%, `ml_model` 42%, `merchant_location` 1% | `ml_model` là suy đoán, kém chắc hơn GPS |
| location_month | `location_month` | DATE | location | 98% = tháng hiện tại | Tháng cũ hơn → vị trí cũ |
| vertical_top1 | `most_newvertical_merchant` | STRING | behavior | 52 ngành | Ngành dùng nhiều nhất |
| vertical_top2 | `second_newvertical_merchant` | STRING | behavior | | Suy luận: ngành nhiều thứ 2 |
| vertical_top3 | `third_newvertical_merchant` | STRING | behavior | | Suy luận: ngành nhiều thứ 3 |
| service_top1 | `most_service_code`, `most_service_description` | STRING | behavior | | |

`first_newvertical_merchant` có `CASHIN BANK` chiếm 72% A30, giống **ngành dùng lần đầu** hơn là top 1. Không dùng làm tiêu chí hành vi.

## Cột bị cấm đọc (PII)

Không SELECT, không lọc, không đưa vào output:

`phone_new, phone_old, email, user_name, dob, yob, kyc_name, kyc_address, kyc_dob, kyc_issue_*, kyc_expired_date, kyc_id_card_*, verify_info, bank_code, bank_name, bank_verify_*, bank_acc_no, email_bank`

Skill không cần chúng: tuổi đã có `age` / `age_group`, vị trí đã có `most_*_a60`.

## Tiêu chí có trong thiết kế cũ nhưng view KHÔNG có

| Tên cũ | Hệ quả |
|---|---|
| user_tier, txn_count_90d, gmv_90d | Không có lớp "giá trị". Không lọc được theo AOV của user |
| voucher_redeem_count, promo_txn_ratio | Không tách được nhóm "săn deal" |
| fraud_promo_flag | Không lọc lạm dụng promo ở bước 4; để tool 4 / hệ thống promotion xử lý |
| home_work_district | Dùng `most_district_a60` / `most_ward_a60` |

## Những gì bước 4 KHÔNG tự đọc

| Cần | Lấy từ | Dùng để |
|---|---|---|
| Số khách quen / khách lâu chưa quay lại của quán | Bước 1 Profile (tool 1) | Tách segment `regular`, `lapsed_*` |
| AOV quán, giờ cao điểm | Bước 1 Profile | Gợi ý min spend, khung giờ (view không có giờ giao dịch) |
| RR benchmark, cost/lượt | Bước 2 Benchmark (tool 3) | Tính expected redeem |

View không có lịch sử mua ở quán, nên số khách quen là số tổng của quán, giả định nằm trọn trong pool vị trí. Ghi vào `assumptions`.
