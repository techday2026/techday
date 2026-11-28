# Merchant Promotion Advisor – Knowledge pack (Voucher suggestion, step 1–3)

Bộ knowledge + mock data cho 3 skill đầu của agent:
**S1 Profile → S2 Benchmark → S3 Voucher**. Target (S4) và Brief (S5) làm sau.

```
knowledge/
  common.yaml               recency bucket, loại voucher, công thức, guardrail, thành phần điểm, confidence
  industry_defaults.yaml    default theo ngành × quy mô (lấp field thiếu + nguồn cho mock)
  objectives/*.yaml         6 playbook: input bắt buộc, rule voucher, eligibility, trọng số, cảnh báo
schemas/
  merchant_profile.schema.json   output S1, chung cho internal & external
  examples/                      1 profile internal (lấy từ mock) + 1 external
mock_data/
  generate_mock_data.py     sinh 5 bảng CSV (đọc knowledge/ để nhất quán)
  validate_patterns.py      kiểm các pattern P1–P8
  data_dictionary.md        mô tả bảng, cột, pattern, bẫy
  output/*.csv
```

## Phạm vi giai đoạn 1
- 6 objective: `acquisition_new_user`, `winback`, `retention_frequency`, `increase_aov`, `offpeak_traffic`, `push_new_product`
- Voucher discount thường: `percent_with_cap`, `fixed_amount`; scope `bill`, riêng `push_new_product` dùng `product`
- Chưa làm cross-sell

## Quy ước chính
- **Một schema profile cho cả hai mode.** External hiển thị đủ field như internal; chỉ field trong
  `required_inputs` của objective đang chọn là bắt buộc (vd `push_new_product` bắt `product_name`, `product_price`).
- **Mỗi field có `source`**: `data` / `declared` / `industry_default` / `missing` → S3 dùng tính confidence.
- **Không hardcode ngưỡng** trong code skill: mọi ngưỡng, trọng số, khoảng ngày nằm trong `knowledge/`.
- **Recency bucket không chồng lấn**: active 0–30, lapsed 31–180, dormant >180, never.
- S3 xuất `eligibility` của playbook theo từng phương án; S4 mới áp dụng để tính pool.

## Chạy lại mock
```bash
cd mock_data
python generate_mock_data.py --seed 42 --merchants 400 --campaigns 3000
python validate_patterns.py
```

## Việc tiếp theo
1. `SKILL.md` cho S1: parse objective (dựa `aliases`), lookup internal / fill default external, tính `completeness`
2. `SKILL.md` + script cho S2: peer group + fallback, loại `is_budget_capped`, so trong cùng dải thiết kế
3. `SKILL.md` + script cho S3: sinh ứng viên → guardrail → chấm điểm → confidence
4. Bộ test case input/output cho từng skill
