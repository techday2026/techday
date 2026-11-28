import type { VoucherOption } from './types'

const nf = new Intl.NumberFormat('vi-VN')

export const num = (n: number | null | undefined) => (n == null ? '—' : nf.format(Math.round(n)))
export const vnd = (n: number | null | undefined) => (n == null ? '—' : `${num(n)}đ`)
export const pct = (x: number | null | undefined, digits = 1) =>
  x == null ? '—' : `${(x * 100).toFixed(digits).replace('.', ',')}%`

// Handoff rule: pool / audience numbers are rounded to hundreds; under 100 shows "<100".
export function roundPool(n: number | null | undefined): string {
  if (n == null) return '—'
  if (n < 100) return '<100'
  return nf.format(Math.round(n / 100) * 100)
}

export function voucherTitle(o: VoucherOption): string {
  const scope = o.voucher_scope === 'product' ? ' sản phẩm' : ''
  if (o.voucher_type === 'percent_with_cap') {
    return `Giảm ${Math.round((o.discount_pct ?? 0) * 100)}%${scope} tối đa ${vnd(o.cap_amount)}`
  }
  return `Giảm ${vnd(o.discount_amount)}${scope}`
}

export const VOUCHER_TYPE_LABEL: Record<VoucherOption['voucher_type'], string> = {
  percent_with_cap: '% có trần',
  fixed_amount: 'Giảm cố định',
}

export const OBJECTIVE_LABEL: Record<string, string> = {
  acquisition_new_user: 'Thu hút khách mới',
  winback: 'Kéo khách cũ quay lại',
  retention_frequency: 'Tăng tần suất mua',
  increase_aov: 'Tăng giá trị đơn',
  offpeak_traffic: 'Tăng khách giờ thấp điểm',
  push_new_product: 'Đẩy sản phẩm mới',
}

export const SEGMENT_LABEL: Record<string, string> = {
  active: 'Khách đang mua',
  lapsed: 'Khách lâu chưa mua',
  dormant: 'Khách ngủ đông',
  never_vertical: 'Chưa mua quán, có thói quen ngành',
  never_other: 'Chưa mua quán, ngành khác',
}

export const CONFIDENCE_LABEL: Record<string, string> = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' }

export const TOOL_LABEL: Record<string, string> = {
  get_industry_benchmark: 'Tra benchmark ngành',
  design_plan: 'Thiết kế voucher',
  suggest_target: 'Tính tệp khách',
  fetch_campaign_performance: 'Replay 7 ngày',
  create_campaign_draft: 'Tạo bản nháp',
}

export const FIELD_LABEL: Record<string, string> = {
  aov: 'AOV',
  margin_pct: 'Margin',
  repeat_rate_30d: 'Tỷ lệ quay lại 30 ngày',
  peak_hours: 'Giờ cao điểm',
  offpeak_hours: 'Giờ thấp điểm',
  monthly_txn: 'Giao dịch/tháng',
  monthly_users: 'Khách/tháng',
  industry: 'Ngành',
  scale: 'Quy mô',
  branch_count: 'Số cửa hàng',
  region: 'Khu vực',
}
