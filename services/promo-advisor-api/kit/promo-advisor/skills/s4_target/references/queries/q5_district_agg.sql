WITH b AS (
  SELECT most_city_a60 city, most_district_a60 district, location_method, age_group,
    [most_newvertical_merchant, second_newvertical_merchant, third_newvertical_merchant] v,
    IFNULL(is_consent,FALSE) AND age_group != '[1]. <18 y/o' AS ok
  FROM `momovn-user-profile.USER_PROFILE.V_USER_PROFILE`
  WHERE is_end_user AND is_active AND NOT IFNULL(is_deleted,FALSE) AND NOT IFNULL(is_momo_employee,FALSE)
    AND is_a30_user AND most_city_a60 IN ('Hồ Chí Minh','Hà Nội','Đà Nẵng','Khánh Hòa')
)
SELECT city, district,
  COUNT(*) a30,
  COUNTIF(ok) eligible,
  COUNTIF(ok AND location_method='gps') eligible_gps,
  COUNTIF(ok AND EXISTS(SELECT 1 FROM UNNEST(v) x WHERE x IN ('COFFEE CHAINS AND MILK TEA','FOOD DELIVERY','FAST FOOD'))) vert_fnb_cafe_tea,
  COUNTIF(ok AND EXISTS(SELECT 1 FROM UNNEST(v) x WHERE x IN ('RESTAURANT','FOOD DELIVERY','FAST FOOD','MASS MERCHANT'))) vert_fnb_restaurant,
  COUNTIF(ok AND EXISTS(SELECT 1 FROM UNNEST(v) x WHERE x IN ('CVS','SUPERMARKET','MASS MERCHANT'))) vert_retail_convenience,
  COUNTIF(ok AND EXISTS(SELECT 1 FROM UNNEST(v) x WHERE x IN ('SHOPPING','MARKETPLACE','MASS ECOM'))) vert_fashion,
  COUNTIF(ok AND EXISTS(SELECT 1 FROM UNNEST(v) x WHERE x IN ('SHOPPING','MASS MERCHANT'))) vert_beauty_spa
FROM b
GROUP BY 1,2
HAVING a30 >= 1000
ORDER BY 1, a30 DESC