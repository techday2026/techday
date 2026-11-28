// Human-in-the-loop workflow helpers: the "[UI] ..." instructions buttons send to the agent, the
// "Bạn quyết" progress flags and plan version snapshots for "Thay đổi so với bản trước".
// Every action that changes numbers asks the agent to re-run the tool, so replies quote fresh tool
// output instead of numbers remembered from earlier turns.
import { CONFIDENCE_LABEL, PREFERENCE_LABEL, SET_LABEL, kfmt, num, pct, roundPool, voucherText } from './format'
import type { CustomDims, PanelState, TargetSet, TargetSetName, VoucherOption } from './types'

export type Decided = {
  industry: boolean
  info: boolean
  pref: boolean
  tset: boolean
  replay: boolean
  approve: boolean
}

export const NO_DECISIONS: Decided = {
  industry: false,
  info: false,
  pref: false,
  tset: false,
  replay: false,
  approve: false,
}

export const ui = {
  confirmIndustry: (label: string, code: string) =>
    `[UI] Xác nhận ngành: ${label} (${code}). Chạy lại get_industry_benchmark với industry=${code}, industry_confirmed=true, rồi design_plan.`,
  overallIndustry: () =>
    '[UI] Không ngành nào hợp: dùng benchmark tổng mọi ngành (industry=overall), rồi design_plan.',
  preference: (p: string) =>
    `[UI] ${PREFERENCE_LABEL[p] ?? p}. Chạy lại design_plan với preference=${p}` +
    ' (rồi suggest_target nếu đã có tệp), dùng số của lần chạy này và cho biết khác gì bản trước.',
  budgetWhatIf: (budget: number) =>
    `[UI] What-if: ngân sách ${budget} VND (${kfmt(budget)}). Chạy lại design_plan và so sánh với plan trước.`,
  compare: () => '[UI] So sánh các phương án voucher trong output design_plan gần nhất, ngắn gọn.',
  replay: (day: number) =>
    `[UI] Chạy replay mô phỏng (fetch_campaign_performance) đến ngày ${day}, chẩn đoán và đề xuất chỉnh.`,
  lowerMinSpend: () =>
    '[UI] Áp dụng đề xuất: hạ min spend (min_spend_factor=0.85). Chạy lại design_plan và suggest_target, cho biết khác gì.',
  finalize: (set: TargetSetName) =>
    `[UI] Chốt plan: tạo draft bằng create_campaign_draft với tệp "${set}", tóm tắt giả định và cảnh báo.`,
  filterTarget: (ages: string[], gender: string) =>
    `[UI] Lọc tệp: ages=${JSON.stringify(ages)}, gender=${gender || 'mọi giới'}.` +
    ' Chạy lại suggest_target (giữ khu vực như lần trước) với bộ lọc này và cho biết tệp còn bao nhiêu.',
  computeTarget: () => '[UI] Tính tệp khách (suggest_target) cho plan hiện tại.',
  customTarget: (dims: CustomDims, location: string, ages: string[], gender: string) =>
    `[UI] Tự chọn đối tượng: custom_relations=${JSON.stringify(dims.relations)}, custom_habit=${dims.habit},` +
    ` custom_near_only=${dims.near_only}, location=${location ? JSON.stringify(location) : 'giữ như lần trước'},` +
    ` ages=${JSON.stringify(ages)}, gender=${gender || 'mọi giới'}. Chạy lại suggest_target với đúng các tiêu chí này` +
    ' và cho biết đối tượng tự chọn nhắm tới khoảng bao nhiêu người, có đủ cho số voucher không.',
  editProgram: (code: string, about: string) =>
    `[UI] Chỉnh kế hoạch từ chương trình ${code} (${about}). Plan và tệp khách của nó đã được chép sang phiên này.` +
    ' Tóm tắt ngắn kế hoạch hiện tại (chưa cần gọi tool) rồi hỏi tôi muốn chỉnh gì; khi tôi nói, chạy lại tool với thay đổi đó.',
  campaignSummary: (days: number) =>
    `[UI] Chương trình đã kết thúc sau ${days} ngày. Gọi fetch_campaign_performance với through_day=${days},` +
    ' tổng kết 3–5 dòng, rồi gợi ý kế hoạch mới từ kết quả này (chưa gọi design_plan).',
  form: (input: Record<string, unknown>, location: string, hasTarget: boolean) =>
    `[UI] Người dùng sửa thông tin đầu vào qua form. Input: ${JSON.stringify(input)}. Khu vực: ${location || 'theo khu vực merchant'}.` +
    ' Gọi lại get_industry_benchmark nếu ngành, merchant hoặc mục tiêu đổi, rồi design_plan với đúng input này' +
    (hasTarget || location ? ' và suggest_target với khu vực trên' : '') +
    '; dùng số của lần chạy này và nêu khác gì bản trước.',
}

// What the user sees in their own bubble for a "[UI]" message.
export function displayText(text: string): string {
  if (!text.startsWith('[UI]')) return text
  const t = text.replace(/^\[UI\]\s*/, '')
  if (t.startsWith('Người dùng sửa thông tin')) return 'Cập nhật thông tin đầu vào'
  if (t.startsWith('Chốt plan')) return 'Chốt plan, tạo bản nháp campaign'
  if (t.startsWith('Chạy replay')) return `Chạy thử ${t.match(/ngày (\d+)/)?.[1] ?? 7} ngày xem thế nào`
  if (t.startsWith('So sánh')) return 'So sánh các phương án'
  if (t.startsWith('What-if')) return `Nếu ngân sách còn ${t.match(/\(([^)]+)\)/)?.[1] ?? ''} thì sao?`
  if (t.startsWith('Lọc tệp')) return 'Lọc lại tệp khách'
  if (t.startsWith('Tự chọn đối tượng')) return 'Tính đối tượng tự chọn'
  if (t.startsWith('Chỉnh chương trình')) return t.match(/"(.*)"/)?.[1] ?? 'Chỉnh chương trình'
  if (t.startsWith('Chương trình đã kết thúc')) return 'Tổng kết và lên kế hoạch mới'
  if (t.startsWith('Chỉnh kế hoạch từ chương trình')) return `Chỉnh kế hoạch ${t.match(/DRAFT-\w+/)?.[0] ?? ''}`.trim()
  if (t.startsWith('Áp dụng đề xuất: hạ min spend')) return 'Áp dụng: hạ min spend (min_spend_factor 0,85)'
  if (t.startsWith('Xác nhận ngành')) return t.split('.')[0]
  if (t.startsWith('Không ngành nào hợp')) return 'Không ngành nào hợp → benchmark tổng'
  return t.split('.')[0]
}

export function targetRow(state: PanelState, optionId: 'P' | 'S', set: TargetSetName): TargetSet | null {
  const opt = state.target?.options.find((o) => o.option_id === optionId)
  return opt?.targeting[set] ?? null
}

export type Snapshot = {
  planVersion: number
  budget: number
  comp: number
  conf: string
  p: VoucherOption
  s: VoucherOption | null
  redeems: number
  cost: number
  tset: TargetSetName
  pool: number | null
}

export function snapshot(state: PanelState, tset: TargetSetName): Snapshot | null {
  const plan = state.plan
  if (!plan) return null
  return {
    planVersion: state.plan_version,
    budget: plan.plan_version_inputs.budget_vnd,
    comp: plan.input_completeness_pct,
    conf: plan.confidence,
    p: plan.primary,
    s: plan.secondary,
    redeems: plan.totals.redeems,
    cost: plan.totals.cost_vnd,
    tset,
    pool: targetRow(state, 'P', tset)?.pool ?? null,
  }
}

export const sameSnapshot = (a: Snapshot, b: Snapshot) =>
  a.planVersion === b.planVersion && a.tset === b.tset && a.pool === b.pool

export type Change = { label: string; before: string; after: string }

export function diff(a: Snapshot, b: Snapshot): Change[] {
  const ch: Change[] = []
  const add = (label: string, before: string, after: string) => ch.push({ label, before, after })
  if (a.budget !== b.budget) add('Ngân sách', kfmt(a.budget), kfmt(b.budget))
  if (a.comp !== b.comp) add('Độ đầy đủ thông tin', `${a.comp}%`, `${b.comp}%`)
  if (a.conf !== b.conf) add('Confidence', CONFIDENCE_LABEL[a.conf], CONFIDENCE_LABEL[b.conf])
  if (a.p.design_key !== b.p.design_key) add('Voucher chính', voucherText(a.p), voucherText(b.p))
  if (a.s && b.s && a.s.design_key !== b.s.design_key) add('Voucher phụ', voucherText(a.s), voucherText(b.s))
  if (a.p.vc_stock !== b.p.vc_stock) add('Stock voucher chính', num(a.p.vc_stock), num(b.p.vc_stock))
  if (a.p.expected_rr !== b.p.expected_rr) add('RR dự kiến', pct(a.p.expected_rr), pct(b.p.expected_rr))
  if (a.redeems !== b.redeems) add('Tổng lượt dùng', num(a.redeems), num(b.redeems))
  if (Math.abs(a.cost - b.cost) > 1000) add('Chi phí', kfmt(a.cost), kfmt(b.cost))
  if ((a.tset !== b.tset || a.pool !== b.pool) && a.pool != null && b.pool != null) {
    add('Tệp', `${SET_LABEL[a.tset]} ~${roundPool(a.pool)}`, `${SET_LABEL[b.tset]} ~${roundPool(b.pool)}`)
  }
  return ch
}
