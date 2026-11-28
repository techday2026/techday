SELECT
  COUNT(*) n_rows, COUNT(DISTINCT agent_id) n_agent,
  COUNTIF(is_end_user) end_user, COUNTIF(is_active) active, COUNTIF(is_deleted) deleted,
  COUNTIF(is_momo_employee) employee, COUNTIF(is_a30_user) a30, COUNTIF(is_consent) consent,
  COUNTIF(is_kyc) kyc,
  COUNTIF(is_end_user AND is_active AND NOT IFNULL(is_deleted,FALSE) AND NOT IFNULL(is_momo_employee,FALSE)) base,
  COUNTIF(is_end_user AND is_active AND NOT IFNULL(is_deleted,FALSE) AND NOT IFNULL(is_momo_employee,FALSE) AND is_a30_user) base_a30,
  COUNTIF(is_end_user AND is_active AND NOT IFNULL(is_deleted,FALSE) AND NOT IFNULL(is_momo_employee,FALSE) AND is_a30_user AND is_consent) base_a30_consent,
  COUNTIF(age_group IS NULL) null_age, COUNTIF(gender IS NULL) null_gender,
  COUNTIF(most_city_a60 IS NULL OR most_city_a60='') null_city,
  COUNTIF(most_district_a60 IS NULL OR most_district_a60='') null_district,
  COUNTIF(most_ward_a60 IS NULL OR most_ward_a60='') null_ward,
  COUNTIF(most_newvertical_merchant IS NULL) null_vertical,
  MIN(creation_date) min_cd, MAX(creation_date) max_cd, MIN(location_month) min_lm, MAX(location_month) max_lm,
  MAX(last_login) max_login, MAX(last_trans) max_trans
FROM `momovn-user-profile.USER_PROFILE.V_USER_PROFILE`
