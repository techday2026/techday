# Mock data – Data dictionary

Sinh bởi `generate_mock_data.py` (seed 42: 400 merchant, 3.000 campaign, 2025-01 → 2026-10).
Schema đặt gần với DMT promotion để sau này swap sang data real: `vc_stock`, `vc_delivery`,
`vc_redeem`, `user_redeem`, `actual_cost`, `gmv`.

| Bảng | Grain | Dùng cho |
|---|---|---|
| `dim_merchant` | 1 merchant | Skill 1 (internal lookup) |
| `merchant_monthly_agg` | merchant × tháng | Skill 1: AOV, txn, users, repeat rate, tỷ trọng giờ |
| `merchant_customer_recency` | merchant × recency bucket (snapshot 2026-11-01) | Skill 1, sau này Skill 4 (pool size) |
| `campaign_history` | 1 campaign (scheme-level) | Skill 2 benchmark, Skill 3 |
| `campaign_perf` | 1 campaign | Skill 2 benchmark |

## Cột quan trọng

**campaign_history**
- `objective`: 1 trong 6 objective của `knowledge/common.yaml`
- `voucher_scope`: `bill` | `product` (product chỉ có ở `push_new_product`)
- `voucher_type`: `percent_with_cap` (dùng `discount_pct`, `cap_amount`) | `fixed_amount` (dùng `discount_amount`)
- `merchant_aov_at_launch`: AOV của merchant lúc chạy, để tính `min_spend / AOV`
- `effective_discount`, `effective_discount_pct`: giảm thực tế / lượt, tính theo `common.voucher_math`
- `time_window`: chỉ có với `offpeak_traffic`
- `planned_budget`: budget operator đặt
- `is_off_playbook`: ~12% campaign thiết kế lệch playbook (giảm quá sâu/nông, min spend quá cao…). Dùng để test skill 3 có tránh các thiết kế kém hay không

**campaign_perf**
- `redemption_rate` = `vc_redeem / vc_stock` (định nghĩa của project)
- `redemption_rate_delivery` = `vc_redeem / vc_delivery` (định nghĩa trong DMT Merchant Fund) – hai cái khác nhau, cần thống nhất khi chuyển sang data real
- `budget_utilization` = `actual_cost / planned_budget`, luôn ≤ 1
- `is_budget_capped`: campaign hết budget giữa chừng → RR bị chặn trên, KHÔNG phản ánh sức hút thật của voucher

## Pattern đã cài (đáp án để test)

Kiểm bằng `python validate_patterns.py`.

| Mã | Pattern | Skill 2/3 cần nhận ra |
|---|---|---|
| P1 | RR tăng theo % giảm thực tế, bão hòa sau ~25–30% | Giảm sâu hơn không tăng RR tương xứng |
| P2 | `min_spend/AOV` > 1.2 → RR giảm mạnh | Neo min spend theo AOV |
| P3 | RR nền: bán lẻ, cafe > nhà hàng > spa > thời trang | Benchmark phải theo ngành |
| P4 | micro < small < medium < chain | Benchmark phải theo quy mô |
| P5 | Cùng thiết kế: retention > acquisition > offpeak > winback | Expected RR khác theo objective |
| P6 | Campaign < 10 ngày RR thấp hẳn | Duration tối thiểu 14 ngày |
| P7 | Product-scope ~10% campaign | Benchmark mỏng → cần fallback |
| P8 | ~24% campaign hết budget | Loại `is_budget_capped` khi tính benchmark RR |

## Bẫy cố ý

- **So sánh RR thô theo objective bị nhiễu bởi thiết kế**: retention vốn giảm nhẹ, increase_aov có min spend cao nên RR thô thấp. Skill 2 phải so trong cùng dải % giảm và min spend.
- **Campaign hết budget** làm RR thấp giả tạo, đặc biệt với voucher giảm sâu.
- **Merchant ít campaign**: lịch sử riêng không đủ mẫu → dùng peer group theo `common.confidence.benchmark_fallback_order`.
