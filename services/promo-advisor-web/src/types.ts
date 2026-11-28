// Shapes of the promo-advisor-api payloads the UI reads. Tool outputs come from the DA kit
// (schemas in services/promo-advisor-api/kit/promo-advisor/schemas); only used fields are typed.

export type Warning = {
  code: string
  message: string
  /** plain-language sentence added by promo-advisor-api (missing in older conversations) */
  plain?: string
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
  effective_discount_pct?: number
  gmv_per_cost?: number
  usage_limit_per_user?: number
  duration_days?: number
  score_parts?: Record<string, number>
}

export type Plan = {
  plan_version_inputs: {
    objective: string
    industry: string
    scale: string
    budget_vnd: number
    days: number | null
    preference: string
    min_spend_factor?: number
  }
  profile: {
    mode?: 'internal' | 'external'
    merchant: Record<string, Field | string | null>
    business: Record<string, Field>
    customers?: Record<string, Field>
  }
  industry_resolution?: IndustryResolution
  benchmark?: Benchmark
  assumed_fields: string[]
  input_completeness_pct: number
  confidence: 'high' | 'medium' | 'low'
  confidence_score?: number
  weights_used?: Record<string, number>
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
  by_voucher_type?: { voucher_type: string; redeem_rate: number; n: number }[]
  excluded?: string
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
  location: { city: string | null; districts: string[] | null; source?: string }
  segments: Record<string, number>
  options: { option_id: string; vc_stock: number; targeting: Record<TargetSetName, TargetSet>; warnings: Warning[] }[]
  warnings: Warning[]
  assumptions: string[]
}

export type Replay = {
  campaign_id: string
  through_day: number
  duration_days: number
  plan?: { forecast_redeems_total?: number }
  days: { day: number; redeems: number; cost_vnd: number; budget_used_pct: number }[]
  forecast_vs_actual: { redeems_forecast: number; redeems_actual: number; delta_pct: number; method: string }
  signals: {
    pace_vs_plan: number
    budget_used_pct: number
    min_spend_over_aov: number
    segments: { segment: string; delivery: number; redeems: number; conv_rate: number }[]
    top_hours: number[]
    top_hours_share_of_redeems?: number
    projected_exhaustion_day?: number | null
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

export type CodeLabel = { code: string; label: string }

export type CatalogMerchant = {
  merchant_id: string
  merchant_name: string
  industry: string
  scale: string
  region: string
  has_customers: boolean
}

// Form choices from the kit (GET /api/v1/catalog).
export type Catalog = {
  industries: CodeLabel[]
  scales: string[]
  objectives: CodeLabel[]
  districts: Record<string, string[]>
  age_groups: string[]
  merchants: CatalogMerchant[]
}

export type DataInfo = { source: string; tables: { name: string; rows: number }[] }

export type DataTable = { name: string; columns: string[]; rows: string[][]; total: number; matched: number }

export type TranscriptEntry = {
  role: 'user' | 'assistant'
  text: string
  trace: {
    id: string
    name: string
    input?: unknown
    ok?: boolean | null
    summary?: string | null
    error?: string | null
    duration_ms?: number | null
  }[]
  error?: string | null
}

export type Conversation = { id: string; state: PanelState; transcript?: TranscriptEntry[] }

export type ConversationSummary = { id: string; title: string; created_at: string; updated_at: string; entries: number }
