---
name: mpa-replay
description: Tool fetch_campaign_performance của Merchant Promotion Advisor - replay N ngày đầu của một campaign (mock hoặc campaign thật cùng ngành), trả performance theo ngày/segment/giờ, forecast vs actual và các tín hiệu để agent chẩn đoán và đề xuất chỉnh. Dùng sau khi operator chốt plan sơ bộ và hỏi "chạy 7 ngày thì sao", "chiến dịch đang chạy thế nào", "vì sao thấp hơn dự kiến".
---

# Replay (fetch_campaign_performance)

```
S3 design_plan ──> S4 suggest_target ──> REPLAY ──> chẩn đoán (LLM) ──> operator áp dụng ──> design_plan lại / draft
```

## Chạy
`python scripts/replay.py --campaign-id REPLAY_BM_01 --through-day 7 [--data-dir mock_data/output] [--out r.json]`
Output theo `schemas/replay_output.schema.json`. Test: `python tests/run_replay_tests.py`.

## Vai trò: script tính số, LLM giải thích
Script trả `signals` và `warnings` (dữ kiện). Agent tự viết chẩn đoán dựa trên đó, **không** bịa số ngoài output.

| Tín hiệu | Cách đọc | Gợi ý chỉnh (agent đề xuất, người quyết) |
|---|---|---|
| `PACE_BELOW_PLAN` + `min_spend_over_aov` > 1.2 | Min spend cao so với AOV chặn khách (pattern P2 của kit) | Hạ min spend về 1.0-1.2 x AOV, chạy lại `design_plan` với `min_spend_factor` (min spend đã ≤ 1,2 x AOV thì không phải nguyên nhân chính, xem segment) |
| `SEGMENT_LOW_CONVERSION` (never_*) | Phát cho tệp lạnh tốn delivery, ít redeem | Chuyển sang phương án `recommended`/`narrow` của `suggest_target` |
| `BUDGET_BURNING_FAST` / `projected_exhaustion_day` | Cạn budget trước hết kỳ | Giảm stock hoặc giới hạn theo ngày |
| `top_hours` dồn trưa/chiều | Redeem tập trung giờ cao điểm | Cân nhắc khung giờ ưu tiên (chỉ gợi ý, không tự đặt) |

## Giả định cần nói rõ khi trình bày
- Forecast đến ngày N = forecast cả kỳ × N / duration (tuyến tính). Thực tế redeem dồn đầu kỳ nên cuối kỳ thường bù lại.
- `data_origin = mock`: luôn nói đây là replay mô phỏng, không phải campaign thật. Khi `real`, nêu campaign nguồn (cùng industry/scale/objective), không nêu tên merchant.
- Chỉ hiển thị aggregate, segment < 100 delivery hiển thị "<100".
- Replay = agent *đọc* kết quả. Agent không tự áp dụng chỉnh; người bấm áp dụng.
