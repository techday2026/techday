# Data dictionary – S4 Target

## Bảng cho Skill 4 (Target)

| Bảng | Grain | Nguồn | Dùng cho |
|---|---|---|---|
| `user_profile_district_agg` | tỉnh × quận (4 tỉnh, 66 quận) | **Aggregate thật** từ `V_USER_PROFILE`, snapshot 2026-11-25, query `skills/s4_target/references/queries/q5_district_agg.sql`. Bỏ quận < 5.000 user A30 | Skill 4 mode mock |
| `merchant_location` | 1 merchant | Mock: `generate_target_mock.py` gán quận theo trọng số `eligible` trong tỉnh của `region` | Skill 4: vị trí quán khi S1 không có quận |

**user_profile_district_agg**
- `a30`: user base (end user, active, chưa xoá, không phải nhân viên) có `is_a30_user`
- `eligible`: `a30` + `is_consent` + bỏ nhóm < 18 tuổi (= `base_filter` trong `knowledge/target.yaml`)
- `eligible_gps`: `eligible` có `location_method = 'gps'`
- `vert_<industry>`: `eligible` có ít nhất 1 vertical của ngành (`industry_verticals`) trong top 3 ngành của user

**Bẫy**
- Tên quận theo địa giới **cũ** (HCM có cả `Thủ Đức`, `Quận 2`, `Quận 9`).
- `OTHER` trong `dim_merchant` được map sang Khánh Hòa cho mock, không đại diện mọi tỉnh khác.
- F&B hiếm khi nằm trong top 3 ngành (~5–6% eligible nội thành HCM, ~2% Đà Nẵng): dùng làm segment ưu tiên, không lọc cứng.