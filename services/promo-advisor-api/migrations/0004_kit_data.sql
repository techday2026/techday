-- Kit data (the DA kit's mock_data/output/*.csv) lives in Postgres: one table per file, every column
-- TEXT so values reach the kit scripts exactly as the CSV wrote them; _row keeps the file order.
-- Loaded from the kit when empty (app/kitdata.py); replaced by an import on the Cấu hình page.
CREATE TABLE IF NOT EXISTS kit_datasets (
    name TEXT PRIMARY KEY,
    columns JSONB NOT NULL,
    loaded_at TEXT NOT NULL,
    source TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kit_campaign_history (
    _row INTEGER PRIMARY KEY,
    "campaign_id" TEXT,
    "merchant_id" TEXT,
    "industry" TEXT,
    "scale" TEXT,
    "region" TEXT,
    "objective" TEXT,
    "voucher_scope" TEXT,
    "voucher_type" TEXT,
    "discount_pct" TEXT,
    "discount_amount" TEXT,
    "cap_amount" TEXT,
    "min_spend" TEXT,
    "product_price" TEXT,
    "merchant_aov_at_launch" TEXT,
    "effective_discount" TEXT,
    "effective_discount_pct" TEXT,
    "usage_limit_per_user" TEXT,
    "time_window" TEXT,
    "start_date" TEXT,
    "end_date" TEXT,
    "duration_days" TEXT,
    "vc_stock" TEXT,
    "planned_budget" TEXT,
    "is_off_playbook" TEXT
);

CREATE TABLE IF NOT EXISTS kit_campaign_perf (
    _row INTEGER PRIMARY KEY,
    "campaign_id" TEXT,
    "vc_stock" TEXT,
    "vc_delivery" TEXT,
    "vc_redeem" TEXT,
    "is_budget_capped" TEXT,
    "user_redeem" TEXT,
    "actual_cost" TEXT,
    "gmv" TEXT,
    "redemption_rate" TEXT,
    "redemption_rate_delivery" TEXT,
    "budget_utilization" TEXT,
    "cost_per_redeem" TEXT,
    "gmv_per_cost" TEXT
);

CREATE TABLE IF NOT EXISTS kit_dim_merchant (
    _row INTEGER PRIMARY KEY,
    "merchant_id" TEXT,
    "merchant_name" TEXT,
    "industry" TEXT,
    "scale" TEXT,
    "region" TEXT,
    "branch_count" TEXT,
    "onboard_date" TEXT
);

CREATE TABLE IF NOT EXISTS kit_merchant_customer_recency (
    _row INTEGER PRIMARY KEY,
    "merchant_id" TEXT,
    "snapshot_date" TEXT,
    "recency_bucket" TEXT,
    "user_count" TEXT
);

CREATE TABLE IF NOT EXISTS kit_merchant_location (
    _row INTEGER PRIMARY KEY,
    "merchant_id" TEXT,
    "city" TEXT,
    "district" TEXT,
    "location_source" TEXT
);

CREATE TABLE IF NOT EXISTS kit_merchant_monthly_agg (
    _row INTEGER PRIMARY KEY,
    "merchant_id" TEXT,
    "partition_month" TEXT,
    "monthly_txn" TEXT,
    "monthly_users" TEXT,
    "gmv" TEXT,
    "aov" TEXT,
    "repeat_rate_30d" TEXT,
    "peak_hour_txn_share" TEXT,
    "offpeak_hour_txn_share" TEXT
);

CREATE TABLE IF NOT EXISTS kit_replay_campaigns (
    _row INTEGER PRIMARY KEY,
    "campaign_id" TEXT,
    "industry" TEXT,
    "scale" TEXT,
    "objective" TEXT,
    "voucher_type" TEXT,
    "effective_discount" TEXT,
    "min_spend" TEXT,
    "merchant_aov" TEXT,
    "vc_stock" TEXT,
    "planned_budget" TEXT,
    "duration_days" TEXT,
    "forecast_redeems" TEXT,
    "source" TEXT
);

CREATE TABLE IF NOT EXISTS kit_replay_daily (
    _row INTEGER PRIMARY KEY,
    "campaign_id" TEXT,
    "day" TEXT,
    "segment" TEXT,
    "hour" TEXT,
    "vc_delivery" TEXT,
    "vc_redeem" TEXT,
    "actual_cost" TEXT,
    "gmv" TEXT
);

CREATE TABLE IF NOT EXISTS kit_user_profile_district_agg (
    _row INTEGER PRIMARY KEY,
    "snapshot_date" TEXT,
    "city" TEXT,
    "district" TEXT,
    "a30" TEXT,
    "eligible" TEXT,
    "eligible_gps" TEXT,
    "vert_fnb_cafe_tea" TEXT,
    "vert_fnb_restaurant" TEXT,
    "vert_retail_convenience" TEXT,
    "vert_fashion" TEXT,
    "vert_beauty_spa" TEXT
);
