import type { Catalog, PanelState, VoucherOption } from '../types'

const voucher = (over: Partial<VoucherOption>): VoucherOption => ({
  option_id: 'P',
  role: 'primary',
  voucher_type: 'fixed_amount',
  voucher_scope: 'bill',
  discount_pct: null,
  discount_amount: 6000,
  cap_amount: null,
  min_spend: 42000,
  vc_stock: 12924,
  expected_rr: 0.083,
  rr_basis: 'dải thiết kế, n=28',
  budget_share: 0.7,
  budget_vnd: 7_000_000,
  expected_redeems: 1073,
  expected_cost_vnd: 6_439_907,
  score: 83.6,
  design_key: 'fixed_amount|42000|0.143',
  ...over,
})

// Trimmed from the kit's banh_mi_demo pipeline output (dữ liệu mô phỏng).
export const PLAN_STATE: PanelState = {
  industry_resolution: {
    industry: 'fnb_restaurant',
    status: 'suggested',
    candidates: [
      { industry: 'fnb_restaurant', label: 'F&B – Nhà hàng / Quán ăn', reason: "khớp từ khóa 'bánh mì'" },
      { industry: 'fnb_cafe_tea', label: 'F&B – Cafe / Trà sữa', reason: 'ngành gần' },
    ],
  },
  benchmark: {
    n_campaigns: 39,
    peer_group: 'industry+scale+objective+voucher_scope',
    peer_fallback_level: 0,
    redeem_rate: 0.0811,
    cost_per_redeem_vnd: 13907,
    aov_vnd: 76000,
    gmv_per_cost: 7.31,
    sample_ok: true,
  },
  plan: {
    plan_version_inputs: {
      objective: 'increase_aov',
      industry: 'fnb_restaurant',
      scale: 'micro',
      budget_vnd: 10_000_000,
      days: 14,
      preference: 'balanced',
    },
    profile: {
      merchant: { industry: { value: 'fnb_restaurant', source: 'declared' } },
      business: {
        aov: { value: 35000, source: 'declared' },
        repeat_rate_30d: { value: 0.3, source: 'industry_default' },
      },
    },
    assumed_fields: ['repeat_rate_30d'],
    input_completeness_pct: 66.7,
    confidence: 'high',
    primary: voucher({}),
    secondary: voucher({
      option_id: 'S',
      role: 'secondary',
      voucher_type: 'percent_with_cap',
      discount_pct: 0.2,
      discount_amount: null,
      cap_amount: 6000,
      vc_stock: 5538,
      budget_share: 0.3,
      expected_redeems: 459,
      design_key: 'percent_with_cap|42000|0.143',
    }),
    options: [],
    totals: { redeems: 1532, cost_vnd: 9_199_440, gmv_vnd: 64_344_000 },
    warnings: [{ code: 'LIABILITY_HIGH', message: 'Chi phí tối đa vượt 2 x budget' }],
    source: 'mock',
  },
  plan_version: 2,
  plan_changes: [{ field: 'AOV', before: '80.000đ', after: '35.000đ' }],
  target: {
    estimate_source: 'mock',
    snapshot_date: '2026-11-25',
    location: { city: 'Hồ Chí Minh', districts: ['Quận 1'] },
    segments: { active: 0, never_vertical: 7165, never_other: 121283 },
    options: [
      {
        option_id: 'P',
        vc_stock: 12924,
        warnings: [],
        targeting: {
          narrow: { segments: ['never_vertical'], pool: 4704, capacity: 235.2, expected_redeem: 235, expected_cost: 1_411_200, reach_score: 0.11 },
          recommended: { segments: ['never_vertical', 'never_other'], pool: 69098, capacity: 1287.2, expected_redeem: 1073, expected_cost: 6_436_152, reach_score: 0.6 },
          broad: { segments: ['never_vertical', 'never_other'], pool: 128448, capacity: 2177.5, expected_redeem: 1073, expected_cost: 6_436_152, reach_score: 1 },
        },
      },
    ],
    warnings: [
      { code: 'CONSENT_UNVERIFIED', message: 'Đang lọc is_consent = TRUE nhưng chưa xác nhận nghĩa của cột' },
      {
        code: 'MOCK_SOURCE',
        message: 'Số khu vực lấy từ aggregate theo quận (snapshot)',
        plain: 'Số người là số tổng hợp theo quận, chưa đếm trực tiếp.',
      },
    ],
    assumptions: [],
  },
  target_stale: false,
  replay: null,
  draft: null,
}

// Trimmed GET /api/v1/catalog (mock merchants are simulated data).
export const CATALOG: Catalog = {
  industries: [
    { code: 'fnb_cafe_tea', label: 'F&B – Cafe / Trà sữa' },
    { code: 'fnb_restaurant', label: 'F&B – Nhà hàng / Quán ăn' },
  ],
  scales: ['micro', 'small', 'medium', 'chain'],
  objectives: [
    { code: 'acquisition_new_user', label: 'Thu hút khách mới' },
    { code: 'increase_aov', label: 'Tăng giá trị đơn hàng' },
    { code: 'push_new_product', label: 'Đẩy sản phẩm mới' },
  ],
  districts: { 'Hồ Chí Minh': ['Quận 1', 'Quận 3'], 'Hà Nội': ['Cầu Giấy'] },
  age_groups: ['[2]. 18 - 22 y/o', '[3]. 23 - 26 y/o'],
  merchants: [
    { merchant_id: 'M00002', merchant_name: 'Coffee Sen 002', industry: 'fnb_cafe_tea', scale: 'chain', region: 'DN', has_customers: false },
    { merchant_id: 'M00003', merchant_name: 'Coffee Nắng 003', industry: 'fnb_cafe_tea', scale: 'small', region: 'HCM', has_customers: true },
  ],
}
