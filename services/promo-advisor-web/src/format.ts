import type { Field, TargetSetName, VoucherOption } from './types'

const nf = new Intl.NumberFormat('vi-VN')

export const num = (n: number | null | undefined) => (n == null ? '—' : nf.format(Math.round(n)))
export const vnd = (n: number | null | undefined) => (n == null ? '—' : `${num(n)}đ`)
export const pct = (x: number | null | undefined, digits = 1) =>
  x == null ? '—' : `${(x * 100).toFixed(digits).replace('.', ',')}%`
export const dec = (x: number | null | undefined, digits = 1) =>
  x == null ? '—' : x.toFixed(digits).replace('.', ',')

// Compact money: 6,4 tr · 80k · 900đ.
export function kfmt(n: number | null | undefined): string {
  if (n == null) return '—'
  const a = Math.abs(n)
  if (a >= 1_000_000) return `${dec(n / 1_000_000)} tr`
  if (a >= 1000) return `${Math.round(n / 1000)}k`
  return `${Math.round(n)}đ`
}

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

export const voucherText = (o: VoucherOption) => `${voucherTitle(o)} cho đơn từ ${vnd(o.min_spend)}`

// Big label on the voucher ticket: -8k or -20%.
export const ticketText = (o: VoucherOption) =>
  o.voucher_type === 'percent_with_cap' ? `-${Math.round((o.discount_pct ?? 0) * 100)}%` : `-${kfmt(o.discount_amount)}`

export const VOUCHER_TYPE_LABEL: Record<string, string> = {
  percent_with_cap: 'Giảm % có trần',
  fixed_amount: 'Giảm tiền cố định',
}

export const OBJECTIVE_LABEL: Record<string, string> = {
  acquisition_new_user: 'Thu hút khách mới',
  winback: 'Kéo khách cũ quay lại',
  retention_frequency: 'Giữ chân / tăng tần suất khách quen',
  increase_aov: 'Tăng giá trị đơn hàng',
  offpeak_traffic: 'Lấp khung giờ vắng khách',
  push_new_product: 'Đẩy sản phẩm mới',
}

export const SEGMENT_LABEL: Record<string, string> = {
  active: 'Khách đang mua',
  lapsed: 'Khách lâu chưa quay lại',
  dormant: 'Khách ngủ đông',
  never_vertical: 'Chưa mua tại quán · có mua cùng ngành',
  never_other: 'Chưa mua tại quán · ngành khác',
}

export const SET_LABEL: Record<TargetSetName, string> = { narrow: 'Hẹp', recommended: 'Đề xuất', broad: 'Rộng', custom: 'Tự chọn' }

export const SCALE_LABEL: Record<string, string> = {
  micro: 'Siêu nhỏ (1 cửa hàng)',
  small: 'Nhỏ',
  medium: 'Vừa',
  chain: 'Chuỗi',
}

export const PREFERENCE_LABEL: Record<string, string> = {
  balanced: 'Cân bằng',
  roi: 'Ưu tiên ROI',
  growth: 'Ưu tiên tăng trưởng',
}

export const CONFIDENCE_LABEL: Record<string, string> = { high: 'Cao', medium: 'Trung bình', low: 'Thấp' }

export const SCORE_PART_LABEL: Record<string, string> = {
  fit: 'Phù hợp playbook',
  expected_rr: 'RR dự kiến',
  reach: 'Độ phủ tệp',
  cost_efficiency: 'Hiệu quả chi phí',
  budget_fit: 'Khớp ngân sách',
  risk: 'Rủi ro (cao = an toàn)',
}

export const SOURCE_LABEL: Record<Field['source'], string> = {
  declared: 'người dùng khai',
  data: 'từ data',
  industry_default: 'trung bình ngành',
  missing: 'chưa có',
}

export const TOOL_LABEL: Record<string, string> = {
  get_industry_benchmark: 'Tra benchmark ngành',
  design_plan: 'Thiết kế voucher',
  suggest_target: 'Tính tệp khách',
  fetch_campaign_performance: 'Replay campaign',
  monitor_campaign: 'Theo dõi chương trình',
  estimate_campaign_change: 'Ước tính chỉnh',
  create_campaign_draft: 'Tạo bản nháp',
}

export const FIELD_LABEL: Record<string, string> = {
  merchant_name: 'Tên',
  industry: 'Ngành',
  scale: 'Quy mô',
  region: 'Khu vực',
  branch_count: 'Số cửa hàng',
  aov: 'AOV',
  margin_pct: 'Biên lợi nhuận',
  repeat_rate_30d: 'Tỷ lệ mua lại 30 ngày',
  peak_hours: 'Giờ cao điểm',
  offpeak_hours: 'Giờ thấp điểm',
  monthly_txn: 'Giao dịch/tháng',
  monthly_users: 'Khách/tháng',
  active: 'Khách active',
  lapsed: 'Khách lapsed',
  dormant: 'Khách dormant',
}

// "[2]. 18 - 22 y/o" -> "18 - 22"
export const ageLabel = (a: string) => a.replace(/^\[\d+\]\.\s*/, '').replace(' y/o', '')

export const CITY_REGION: Record<string, string> = { 'Hồ Chí Minh': 'HCM', 'Hà Nội': 'HN', 'Đà Nẵng': 'DN', 'Khánh Hòa': 'OTHER' }
export const REGION_CITY: Record<string, string> = { HCM: 'Hồ Chí Minh', HN: 'Hà Nội', DN: 'Đà Nẵng', OTHER: 'Khánh Hòa' }
