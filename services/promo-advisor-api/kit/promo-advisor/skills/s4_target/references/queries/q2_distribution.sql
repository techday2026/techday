WITH b AS (
  SELECT * FROM `momovn-user-profile.USER_PROFILE.V_USER_PROFILE`
  WHERE is_end_user AND is_active AND NOT IFNULL(is_deleted,FALSE) AND NOT IFNULL(is_momo_employee,FALSE) AND is_a30_user
)
SELECT 'age_group' dim, IFNULL(age_group,'NULL') val, COUNT(*) n FROM b GROUP BY 1,2
UNION ALL SELECT 'gender', IFNULL(gender,'NULL'), COUNT(*) FROM b GROUP BY 1,2
UNION ALL SELECT 'location_method', IFNULL(location_method,'NULL'), COUNT(*) FROM b GROUP BY 1,2
UNION ALL SELECT 'most_region', IFNULL(most_region,'NULL'), COUNT(*) FROM b GROUP BY 1,2
UNION ALL SELECT 'most_group_region_vn', IFNULL(most_group_region_vn,'NULL'), COUNT(*) FROM b GROUP BY 1,2
UNION ALL SELECT 'most_newvertical_merchant', IFNULL(most_newvertical_merchant,'NULL'), COUNT(*) FROM b GROUP BY 1,2
UNION ALL SELECT 'first_newvertical_merchant', IFNULL(first_newvertical_merchant,'NULL'), COUNT(*) FROM b GROUP BY 1,2
UNION ALL SELECT 'device_os', IFNULL(device_os,'NULL'), COUNT(*) FROM b GROUP BY 1,2
UNION ALL SELECT 'kyc_level', IFNULL(kyc_level,'NULL'), COUNT(*) FROM b GROUP BY 1,2
UNION ALL SELECT 'location_month', CAST(location_month AS STRING), COUNT(*) FROM b GROUP BY 1,2
UNION ALL SELECT 'city_top', IFNULL(most_city_a60,'NULL'), COUNT(*) FROM b GROUP BY 1,2
ORDER BY dim, n DESC
