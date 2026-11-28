# Profile facts (đo từ BigQuery, snapshot 2026-11-25)

Query gốc: `queries/q1_base.sql`, `queries/q2_distribution.sql`, `queries/q3_vertical_district.sql`. Chạy ngày 2026-11-26, dry-run trước, `--maximum_bytes_billed` 3–10 GB. Bytes quét: q1 7,6 GB, q2 3,0 GB, q3 1,5 GB.

"Base" = `is_end_user AND is_active AND NOT is_deleted AND NOT is_momo_employee`.

## Quy mô

| Lớp | User |
|---|---|
| Toàn view | 116.636.599 |
| Base | 59.042.272 |
| Base + `is_a30_user` | 13.296.342 |
| Base + A30 + `is_consent` | 9.393.416 |

## Gotchas

1. **Chỉ có snapshot mới nhất.** `creation_date` chỉ có 1 giá trị (2026-11-25) (q1). Không đo được profile tại thời điểm quá khứ, không backtest được tệp với campaign cũ.

2. **Vị trí chỉ có ở user active.** `most_city_a60` null 89,4 tr / 116,6 tr toàn view, nhưng chỉ 268 nghìn / 13,3 tr trong A30 (q1, q2). Luôn lọc A30 trước khi lọc vị trí, nếu không tỷ lệ "không rõ vị trí" bị phóng đại.

3. **Tên quận theo địa giới cũ.** Ở HCM có cả `Thủ Đức` lẫn `Quận 2`, `Quận 9` (q3). Từ 1/7/2025 VN bỏ cấp huyện, nên địa chỉ merchant mới có thể chỉ có phường mới. Khi map địa chỉ quán sang tiêu chí: thử tên quận cũ; với HCM vùng Thủ Đức thì gộp `Thủ Đức`, `Quận 2`, `Quận 9`. Ghi rõ trong output đã map thế nào.

4. **Một số giá trị quận bị mã hoá** (chuỗi base64, vài user mỗi giá trị) (q3). Bỏ qua, không ảnh hưởng pool.

5. **`location_method = ml_model` chiếm 42% A30** (q2). Vị trí của nhóm này là suy đoán. Khi pool đủ lớn, phương án `narrow` có thể chỉ lấy `gps` để chắc user thật sự ở gần quán.

6. **Ngành F&B hiếm khi nằm trong top 3 ngành của user.** Top 1 bị chiếm bởi P2P (3,7 tr), AIRTIME (1,7 tr), CASHIN BANK (0,95 tr) (q2). Số user A30 có ngành F&B ở top1 / top2 / top3 (q2, q3):

   | Ngành | top1 | top2 | top3 |
   |---|---|---|---|
   | FOOD DELIVERY | 19.359 | 61.995 | 50.297 |
   | COFFEE CHAINS AND MILK TEA | 12.836 | 22.388 | 29.445 |
   | MASS MERCHANT | 71.813 | 38.784 | 42.992 |
   | FAST FOOD | 2.185 | 5.544 | 6.621 |
   | RESTAURANT | 503 | 4.672 | 4.485 |
   | CVS | 51.640 | 47.295 | 67.059 |
   | SUPERMARKET | 31.822 | 22.343 | 30.006 |

   Hệ quả: dùng "ngành F&B trong top 3" (kể cả MASS MERCHANT) làm **bộ lọc bắt buộc** chỉ giữ ~8% pool nội thành (Quận 3: 5.238 / 68.276, q4), thấp hơn nữa ở tỉnh. Mặc định dùng ngành làm **segment ưu tiên** (RR cao hơn), không làm bộ lọc cứng. Chỉ lọc cứng khi pool sau lọc vẫn > 3× stock.

7. **`is_consent` chưa rõ nghĩa.** 9,39 tr / 13,3 tr A30 = 71% có `TRUE`. Chưa có tài liệu nói consent cho marketing hay cho điều khoản khác. Mặc định vẫn lọc `is_consent = TRUE` (an toàn hơn), ghi warning `CONSENT_UNVERIFIED` cho tới khi data owner xác nhận.

8. **`age_group` có prefix thứ tự**: `[1]. <18 y/o`, `[2]. 18 - 22 y/o`, `[3]. 23 - 26 y/o`, `[4]. 27 - 30 y/o`, `[5]. 31 - 35 y/o`, `[6]. 36 - 40 y/o`, `[7]. >40 y/o`. Lọc bằng đúng chuỗi hoặc `LEFT(age_group, 3)`. Nhóm `<18` (753 nghìn A30) nên loại khỏi voucher có điều kiện tài chính.

## Phân bố A30 tham khảo

**Tuổi:** 18–22: 3,72 tr · 23–26: 2,53 tr · 27–30: 1,84 tr · 31–35: 1,91 tr · 36–40: 1,16 tr · >40: 1,38 tr · <18: 0,75 tr

**Giới tính:** male 6,54 tr · female 5,52 tr · unknown 1,24 tr

**Tỉnh top:** HCM 3,77 tr · Hà Nội 2,33 tr · Bình Dương 647 nghìn · Đồng Nai 485 nghìn · Đà Nẵng 431 nghìn

**Quận HCM (A30):** Bình Thạnh 350.150 · Gò Vấp 345.239 · Thủ Đức 331.269 · Quận 9 308.197 · Quận 7 250.461 · Tân Bình 232.205 · Bình Tân 231.549 · Quận 12 231.182 · Tân Phú 198.208 · Bình Chánh 154.231 · Quận 1 152.894 · Quận 2 128.902 · Quận 8 117.738 · Hóc Môn 109.555 · Quận 10 108.393 · Quận 3 82.155 · Phú Nhuận 74.730 · Củ Chi 74.249 · Quận 5 63.002 · Nhà Bè 57.594 · Quận 6 57.281 · Quận 4 49.066 · Quận 11 48.884 · Cần Giờ 12.528
