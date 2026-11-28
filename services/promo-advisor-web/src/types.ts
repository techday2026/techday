// Shapes of the promo-advisor-api payloads the UI reads. Tool outputs come from the DA kit
// (schemas in services/promo-advisor-api/kit/promo-advisor/schemas); only used fields are typed.

export type Warning = {
  code: string
  message: string
  impact?: string
  fix?: string
  workaround?: string
}

export type Field<T = unknown> = { value: T; source: 'data' | 'declared' | 'industry_default' | 'missing' }

export type VoucherOption = {
  option_id: string
  role: 'primary' | 'secondary' | 'alternative'
  voucher_type: 'percent_with_cap' | 'fixed_amount'
  voucher_scope: 'bill' | 'product'
  discount_pct: number | null
  discount_amount: number | null
  cap_amount: number | null
  min_spend: number
  vc_stock: number
  expected_rr: number
  rr_basis: string
  budget_share: number
  budget_vnd: number
  expected_redeems: number
  expected_cost_vnd: number
  score: number
  design_key: string
}

export type Plan = {
  plan_version_inputs: {
    objective: string
    industry: string
    scale: string
    budget_vnd: number
    days: number | null
    preference: string
  }
  profile: {
    merchant: Record<string, Field | string | null>
    business: Record<string, Field>
  }
  assumed_fields: string[]
  input_completeness_pct: number
  confidence: 'high' | 'medium' | 'low'
  primary: VoucherOption
  secondary: VoucherOption | null
  options: VoucherOption[]
  totals: { redeems: number; cost_vnd: number; gmv_vnd: number; note?: string }
  warnings: Warning[]
  source: string
}

export type Benchmark = {
  n_campaigns: number
  peer_group: string
  peer_fallback_level: number
  redeem_rate: number
  cost_per_redeem_vnd: number
  aov_vnd: number
  gmv_per_cost: number
  sample_ok: boolean
}

export type IndustryResolution = {
  industry: string
  status: 'exact' | 'suggested' | 'overall'
  candidates: { industry: string; label: string; reason: string }[]
  note?: string
}

export type TargetSetName = 'narrow' | 'recommended' | 'broad'

export type TargetSet = {
  segments: string[]
  pool: number
  capacity: number
  expected_redeem: number
  expected_cost: number
  reach_score: number
}

export type Target = {
  estimate_source: string
  snapshot_date: string | null
  location: { city: string | null; districts: string[] | null }
  segments: Record<string, number>
  options: { option_id: string; vc_stock: number; targeting: Record<TargetSetName, TargetSet>; warnings: Warning[] }[]
  warnings: Warning[]
  assumptions: string[]
}

export type Replay = {
  campaign_id: string
  through_day: number
  duration_days: number
  days: { day: number; redeems: number; cost_vnd: number; budget_used_pct: number }[]
  forecast_vs_actual: { redeems_forecast: number; redeems_actual: number; delta_pct: number; method: string }
  signals: {
    pace_vs_plan: number
    budget_used_pct: number
    min_spend_over_aov: number
    segments: { segment: string; delivery: number; redeems: number; conv_rate: number }[]
    top_hours: number[]
  }
  warnings: Warning[]
  data_origin: 'mock' | 'real'
}

export type Draft = {
  draft_id: string
  status: 'pending_approval' | 'approved' | 'rejected'
  created_at: string
  created_by: string
  decided_at: string | null
  decided_by: string | null
  brief_markdown: string
}

export type PanelState = {
  industry_resolution: IndustryResolution | null
  benchmark: Benchmark | null
  plan: Plan | null
  plan_version: number
  plan_changes: { field: string; before: string; after: string }[]
  target: Target | null
  target_stale: boolean
  replay: Replay | null
  draft: Draft | null
}

export type AgentEvent =
  | { type: 'text'; text: string }
  | { type: 'status'; status: 'thinking' | 'tool' }
  | { type: 'tool_start'; id: string; name: string; input: unknown }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; duration_ms: number; summary: string; error?: string }
  | { type: 'state'; state: PanelState }
  | { type: 'error'; message: string }
  | { type: 'ping' }
  | { type: 'done' }

export const EMPTY_STATE: PanelState = {
  industry_resolution: null,
  benchmark: null,
  plan: null,
  plan_version: 0,
  plan_changes: [],
  target: null,
  target_stale: false,
  replay: null,
  draft: null,
}
