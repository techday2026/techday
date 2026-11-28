WITH b AS (
  SELECT most_newvertical_merchant m, second_newvertical_merchant s, third_newvertical_merchant t, most_city_a60 c, most_district_a60 d, most_ward_a60 w
  FROM `momovn-user-profile.USER_PROFILE.V_USER_PROFILE`
  WHERE is_end_user AND is_active AND NOT IFNULL(is_deleted,FALSE) AND NOT IFNULL(is_momo_employee,FALSE) AND is_a30_user
)
SELECT 'second' dim, IFNULL(s,'NULL') val, COUNT(*) n FROM b GROUP BY 1,2
UNION ALL SELECT 'third', IFNULL(t,'NULL'), COUNT(*) FROM b GROUP BY 1,2
UNION ALL SELECT 'hcm_district', IFNULL(d,'NULL'), COUNT(*) FROM b WHERE c='Hồ Chí Minh' GROUP BY 1,2
UNION ALL SELECT 'n_distinct', 'district', COUNT(DISTINCT CONCAT(c,'|',d)) FROM b
UNION ALL SELECT 'n_distinct', 'ward', COUNT(DISTINCT CONCAT(c,'|',d,'|',w)) FROM b
ORDER BY dim, n DESC
