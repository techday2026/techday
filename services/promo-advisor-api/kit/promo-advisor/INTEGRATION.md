# promo-advisor: gộp S1–S4 và nối vào agent workflow

Nguồn: kit S1–S3 (DA, `files (1)`) + gói S4 (DA2, `mpa-s4-target`), gộp 26/11. Không file nào trùng tên, trừ README (đổi thành `README_S1-S3.md`, `README_S4.md`).

## Trạng thái từng bước

| Bước | Có gì | Còn thiếu |
|---|---|---|
| S1 Profile | `scripts/benchmark.py` (profile + gợi ý ngành) | Đã chạy với mock |
| S2 Benchmark | `scripts/benchmark.py` (peer group + fallback, loại `is_budget_capped`) | Đã chạy với mock |
| S3 Voucher | `scripts/design_plan.py` (ứng viên → guardrail → chấm điểm → chính/phụ) | Đã chạy với mock |
| S4 Target | SKILL.md, `scripts/s4_target.py`, `target.yaml`, 6 test PASS | hiệu chỉnh `take_rate` |
| S5 Brief | — | chưa có; `create_campaign_draft` (SWE) nhận output của S3 + S4 |
| Replay / chẩn đoán | `scripts/replay.py` | Đã chạy với mock |

## Map sang 5 tool của `tool_contract.json`

| Tool contract | Bước | Ghi chú |
|---|---|---|
| `get_industry_benchmark` | S1 + S2 | |
| `design_plan` | S3 | |
| `suggest_target` | S4 | v3: có pool (ruling sửa 26/11, số làm tròn tới trăm khi hiển thị) |
| `fetch_campaign_performance` | replay | chưa có |
| `create_campaign_draft` | S5 | chưa có |

> Các câu hỏi dưới đây đã được chốt 26/11, xem `CLAUDE.md` và `tool_contract.json` mục `decisions_2026_11_26`.

## (Đã chốt) Câu hỏi trước khi sửa contract sang v3

1. **Pool.** DA ruling 26/11 là "không cần pool", nhưng S4 trả pool, capacity, `reach_score`. Số lấy từ aggregate thật theo quận (USER_PROFILE, snapshot 2026-11-25), không user-level. Chọn: (a) giữ pool, sửa ruling và contract; (b) giữ S4 làm nội bộ, UI chỉ hiện tiêu chí + cảnh báo capacity. Em nghiêng về (a) nếu giám khảo duyệt được nguồn data, vì S4 làm ra đúng "tệp có số" mà demo cần.
2. **Mã objective.** Kit dùng `acquisition_new_user, winback, retention_frequency, increase_aov, offpeak_traffic, push_new_product`. Contract v2 dùng `new/aware/repeat/aov/react/launch`. Đề xuất lấy mã của kit.
3. **Bánh mì không có ngành riêng.** Kit có 5 ngành; test case rơi vào `fnb_restaurant` (default AOV small 120k, margin 40%), lệch với test case 35k / 50%. Nhập 35k/50% là `declared` và ghi đè default.
4. **Định nghĩa RR.** redeem/stock (project) vs redeem/delivery (DMT), chọn một trước khi viết SQL thật.
5. **`is_consent`** chưa xác nhận nghĩa với owner view USER_PROFILE (S4 luôn bật cảnh báo `CONSENT_UNVERIFIED`).

## Chạy

Python dùng env chung `.venv` ở root PnL (đã cài pyyaml, pandas, numpy):

```
.venv/Scripts/python.exe tests/run_s4_tests.py          # 6/6 PASS (mock)
.venv/Scripts/python.exe mock_data/validate_patterns.py
```
`--source bq` của S4 query view thật, ~2,4 GB mỗi lần, chưa chạy.
