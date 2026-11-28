// Plain words for the shop owner ("Chủ quán" mode), built from the kit's knowledge/ui_copy.yaml that
// the API serves in GET /catalog `.ui`. The agent reads the same file, so chat and panel use the same words.
import { kfmt, num, roundPool, vnd } from './format'
import type { Field, PanelState, Plan, Relation, TargetSet, TargetSetName, UiCopy, VoucherOption, Warning } from './types'

// "{a} và {b}" -> values; unknown keys stay visible so a missing value is noticed, not hidden.
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
}

export function voucherPlain(o: VoucherOption, c: UiCopy): string {
  const vt = c.voucher_type
  const text =
    o.voucher_type === 'percent_with_cap'
      ? fill(vt.percent_with_cap, { pct: Math.round((o.discount_pct ?? 0) * 100), cap: vnd(o.cap_amount), min_spend: vnd(o.min_spend) })
      : fill(vt.fixed_amount, { amount: vnd(o.discount_amount), min_spend: vnd(o.min_spend) })
  return o.voucher_scope === 'product' ? text.replace(' cho đơn', ` ${vt.product_scope_suffix}, đơn`) : text
}

// "cứ ~12 voucher phát ra thì 1 cái được dùng"
export const rrPlain = (rr: number, c: UiCopy) => fill(c.glossary.expected_rr, { n: Math.max(1, Math.round(1 / Math.max(rr, 0.001))) })

export const industryNoun = (industry: string | undefined, c: UiCopy) => c.industry_noun[industry ?? 'overall'] ?? c.industry_noun.overall

// Which merchant fields the user (or data) gave vs. guessed from the industry.
export function provided(plan: Plan): { have: number; total: number } {
  const fields = [
    ...Object.values(plan.profile.business ?? {}),
    ...['industry', 'scale', 'merchant_name', 'branch_count'].map((k) => plan.profile.merchant[k]),
  ].filter((f): f is Field => !!f && typeof f === 'object' && 'source' in f)
  return { have: fields.filter((f) => f.source === 'declared' || f.source === 'data').length, total: fields.length }
}

// Demand the audience must absorb: stock × expected redeem rate of the primary voucher.
export function demandOf(state: PanelState): number {
  const p = state.plan?.primary
  const opt = state.target?.options.find((o) => o.option_id === 'P')
  return opt?.demand_expected_redeem_s3 ?? (p ? p.vc_stock * p.expected_rr : 0)
}

export type MeterLevel = 'too_small' | 'ok' | 'too_broad'

export function meter(set: TargetSet, demand: number): { level: MeterLevel; ratio: number } {
  const ratio = demand > 0 ? set.capacity / demand : 0
  return { level: ratio < 1 ? 'too_small' : ratio > 4 ? 'too_broad' : 'ok', ratio }
}

const BUCKET: Record<string, Relation> = {
  active: 'active',
  lapsed: 'lapsed',
  dormant: 'dormant',
  never_vertical: 'never',
  never_other: 'never',
}

export type AudienceLine = { key: string; label: string; value: string }

// A target set described along the 6 audience dimensions of ui_copy.yaml.
export function describeAudience(state: PanelState, set: TargetSetName, c: UiCopy, opts: { ages: string[]; gender: string }): AudienceLine[] {
  const t = state.target
  const row = t?.options.find((o) => o.option_id === 'P')?.targeting[set]
  const dims = Object.fromEntries(c.audience_dimensions.map((d) => [d.key, d]))
  const segs = row?.segments ?? []
  const rel = [...new Set(segs.map((s) => BUCKET[s]).filter(Boolean))]
  const custom = set === 'custom' ? t?.custom_dims : null
  const nearOnly = custom ? custom.near_only : set === 'narrow'
  const noun = industryNoun(state.plan?.plan_version_inputs.industry, c)
  const loc = t?.location
  const where = loc?.city ? `${loc.city}${loc.districts?.length ? ` – ${loc.districts.join(', ')}` : ' (cả tỉnh)'}` : 'Theo khu vực của quán'
  const ageText = opts.ages.length ? opts.ages.map((a) => a.replace(/^\[\d+\]\.\s*/, '').replace(' y/o', '')).join(', ') + ' tuổi' : 'Mọi độ tuổi'
  const genderText = opts.gender === 'male' ? 'nam' : opts.gender === 'female' ? 'nữ' : 'mọi giới tính'
  const habitSame = custom ? custom.habit === 'same' : rel.includes('never') && !segs.includes('never_other')
  const relOpts = dims.relation?.options ?? {}
  const objective = state.plan?.plan_version_inputs.objective
  const excludesActive = !rel.includes('active') && objective !== undefined
  return [
    { key: 'location', label: dims.location?.label ?? 'Vị trí', value: where + (nearOnly ? ' · chỉ người đang ở gần quán' : '') },
    { key: 'demographic', label: dims.demographic?.label ?? 'Độ tuổi, giới tính', value: `${ageText}, ${genderText}` },
    { key: 'relation', label: dims.relation?.label ?? 'Quan hệ với quán', value: rel.map((r) => relOpts[r] ?? r).join(' · ') || '—' },
    {
      key: 'habit',
      label: dims.habit?.label ?? 'Thói quen chi tiêu',
      value: rel.includes('never') ? fill((habitSame ? dims.habit?.options?.same : dims.habit?.options?.all) ?? '', { industry_noun: noun }) : '—',
    },
    { key: 'exclude', label: dims.exclude?.label ?? 'Loại trừ', value: excludesActive ? (dims.exclude?.options?.exclude_active ?? '') : 'Không loại trừ' },
    { key: 'spending', label: dims.spending?.label ?? 'Mức chi tiêu', value: 'Chưa có dữ liệu' },
  ]
}

export type PlainWarning = { code: string; text: string; action?: string }

// Up to 3 owner-facing notes in ui_copy order; internal-only codes never show here.
export function plainWarnings(warnings: Warning[], plan: Plan | null, c: UiCopy, max = 3): PlainWarning[] {
  const wp = c.warnings_plain
  const codes = new Set(warnings.map((w) => w.code))
  const biz = plan?.profile.business ?? {}
  if (biz.aov?.source === 'industry_default') codes.add('AOV_DEFAULT')
  if (biz.margin_pct?.source === 'industry_default') codes.add('MARGIN_ASSUMED')
  const out: PlainWarning[] = []
  for (const code of wp.order) {
    if (!codes.has(code)) continue
    const entry = wp[code] as { text: string; action?: string } | undefined
    if (entry?.text) out.push({ code, text: entry.text, action: entry.action })
    if (out.length >= max) break
  }
  return out
}

export function replayPlain(state: PanelState, c: UiCopy): string[] {
  const r = state.replay
  if (!r) return []
  const rp = c.replay_plain
  const noun = industryNoun(state.plan?.plan_version_inputs.industry, c)
  const f = r.forecast_vs_actual
  const lines = [
    fill(rp.headline, {
      day: r.through_day,
      actual: num(f.redeems_actual),
      forecast: num(f.redeems_forecast),
      direction: f.delta_pct < 0 ? 'thấp hơn' : 'cao hơn',
      pct: Math.abs(Math.round(f.delta_pct)),
      budget_pct: Math.round(r.signals.budget_used_pct),
    }),
  ]
  const segs = r.signals.segments
  const tot = segs.reduce((a, s) => a + s.delivery, 0)
  const avg = tot ? segs.reduce((a, s) => a + s.redeems, 0) / tot : 0
  for (const s of segs) {
    if (s.conv_rate != null && s.conv_rate < 0.5 * avg) {
      lines.push(
        fill(rp.segment_low, {
          segment: fill(rp.segment_names[s.segment] ?? s.segment, { industry_noun: noun }),
          n: Math.max(1, Math.round(s.conv_rate * 100)),
        }),
      )
    }
  }
  const x = r.signals.min_spend_over_aov
  lines.push(fill(x > 1.2 ? rp.min_spend_high : rp.min_spend_ok, { x: x.toFixed(1).replace('.', ',') }))
  if (r.signals.top_hours?.length) lines.push(fill(rp.top_hours, { hours: r.signals.top_hours.map((h) => `${h}h`).join(', ') }))
  return lines
}

export const poolPlain = (n: number, c: UiCopy) => fill(c.glossary.pool, { n: roundPool(n) })
export const moneyPlain = (n: number) => kfmt(n)
