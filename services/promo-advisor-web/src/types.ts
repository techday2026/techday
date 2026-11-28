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

export type TargetSetName = 'narrow' | 'recommended' | 'broad' | 'custom'
export type Relation = 'active' | 'lapsed' | 'dormant' | 'never'

export type TargetSet = {
  segments: string[]
  pool: number
  capacity: number
  expected_redeem: number
  expected_cost: number
  reach_score: number
}

// v3.1 user-picked audience (suggest_target custom_*).
export type CustomDims = { relations: Relation[]; habit: 'all' | 'same'; near_only: boolean }

export type Target = {
  estimate_source: string
  snapshot_date: string | null
  location: { city: string | null; districts: string[] | null; source?: string }
  demographic?: { ages?: string[] | null; gender?: string | null } | null
  custom_dims?: CustomDims | null
  segments: Record<string, number>
  options: {
    option_id: string
    vc_stock: number
    demand_expected_redeem_s3?: number
    targeting: Partial<Record<TargetSetName, TargetSet>>
    warnings: Warning[]
  }[]
  warnings: Warning[]
  assumptions: string[]
}

export type Replay = {
  campaign_id: string
  through_day: number
  duration_days: number
  plan?: { forecast_redeems_total?: number; planned_budget?: number; effective_discount?: number; vc_stock?: number }
  days: { day: number; redeems: number; cost_vnd: number; gmv_vnd?: number; budget_used_pct: number; hour_histogram?: number[] }[]
  forecast_vs_actual: { redeems_forecast: number; redeems_actual: number; delta_pct: number; method: string }
  signals: {
    pace_vs_plan: number
    budget_used_pct: number
    budget_burn_vs_prorata?: number | null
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

// GET /api/v1/drafts/{id}: the draft with what the agent put in it.
export type DraftFull = Draft & {
  conversation_id: string
  decision_note?: string | null
  payload: {
    plan_inputs: { objective: string; budget_vnd: number; days: number | null; industry?: string }
    option: VoucherOption
    secondary: VoucherOption | null
    target_set: TargetSetName
    target: TargetSet
    warnings: Warning[]
  }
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
  monitor?: Monitor | null
  estimate?: Estimate | null
  campaign?: Campaign | null
  draft: Draft | null
  // the program (draft code) this conversation was opened to edit, if any
  source_draft?: string | null
}

// v3.2 running campaign ------------------------------------------------------
export type Suggestion = { key: string; level: 'r' | 'w' | 'g' | 'i'; title: string; why: string; effect: string; actions: string[] }

export type Monitor = { campaign_id: string; day: number; suggestions: Suggestion[]; auto_actions: string[] }

export type Projection = {
  daily: number
  total_redeems: number
  total_cost_vnd: number
  cost_per_redeem_vnd: number
  budget_vnd: number
  budget_exhausted_day: number | null
}

export type CampaignVoucher = {
  voucher_type: string
  voucher_scope?: string
  discount_amount: number | null
  discount_pct: number | null
  cap_amount: number | null
  min_spend: number
}

export type Estimate = {
  campaign_id: string
  draft_id?: string | null // the campaign (approved draft) it was estimated for
  through_day: number
  voucher_before: CampaignVoucher
  voucher_after: CampaignVoucher
  before: Projection
  after: Projection
  method: string
  warnings: { code: string; message: string }[]
}

export type CampaignStatus = 'running' | 'paused' | 'ended'

export type AppliedChange = {
  day: number
  action: string
  label: string
  before?: Projection
  after?: Projection
  warnings?: { code: string; message: string }[]
}

export type Campaign = {
  campaign_id: string
  draft_id: string
  status: CampaignStatus
  applied: AppliedChange[]
  started_at?: string | null
}

// GET /api/v1/campaigns: one row per draft. Approved drafts are campaigns (running / paused / ended);
// the others keep their draft status.
export type ListStatus = CampaignStatus | 'pending_approval' | 'rejected'

export type CampaignSummary = {
  conversation_id: string
  title: string
  merchant_name: string | null
  campaign_id: string
  draft_id: string
  kind: 'campaign' | 'draft'
  status: ListStatus
  // false when the conversation was deleted (nothing left to open)
  available: boolean
  is_current: boolean
  created_at: string | null
  started_at: string | null
  updated_at: string
  applied_count: number
  objective: string | null
  budget_vnd: number | null
  days: number | null
  primary: VoucherOption | null
}

export type DataLevel = { key: string; label: string; note: string; on: boolean }

export type CampaignView = {
  overview?: { option: VoucherOption | null; objective: string | null }
  campaign: Campaign
  // the conversation's latest campaign: the only one the agent's estimate applies to
  is_current?: boolean
  day: number
  duration_days: number
  replay: Replay
  monitor: Monitor
  projection: Projection | null
  data_levels: DataLevel[]
  entry?: AppliedChange
  settings?: {
    scenario: string
    scenarios: CodeLabel[]
    share_transactions: boolean
    internal_merchant: boolean
    weekly_revenue: Record<string, number>
  }
}

export type CampaignUpdate = {
  scenario?: string
  share_transactions?: boolean
  week?: number
  revenue_vnd?: number
  advance?: boolean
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

export type ObjectiveOption = CodeLabel & { include_buckets?: string[]; exclude_buckets?: string[] }

// knowledge/ui_copy.yaml (v3.1/v3.2), shared by the web and the agent. Only the parts the UI reads are typed.
type Labelled = { title: string; desc?: string; button?: string }
export type UiCopy = {
  modes: { merchant: string; internal: string }
  glossary: Record<string, string>
  confidence: Record<string, string>
  objective_why: Record<string, string>
  voucher_type: { fixed_amount: string; percent_with_cap: string; product_scope_suffix: string }
  steps: { key: 'offer' | 'audience' | 'review'; title: string; next_button?: string; primary_button?: string; secondary_button?: string }[]
  summary_card: { title: string; numbers: string[]; footnote: string; pool_tooltip: string }
  quick_adjust: Record<string, string>
  audience_dimensions: {
    key: string
    label: string
    options?: Record<string, string>
    no_data_note?: string
    note?: string
    status?: string
  }[]
  industry_noun: Record<string, string>
  target_sets: Record<'recommended' | 'narrow' | 'broad' | 'custom', Labelled>
  audience_meter: Record<'too_small' | 'ok' | 'too_broad', { when: string; label: string }>
  warnings_plain: { order: string[]; internal_only: string[]; footnote_always: string } & Record<string, unknown>
  replay_plain: {
    banner: string
    headline: string
    segment_low: string
    min_spend_ok: string
    min_spend_high: string
    top_hours: string
    actions: Record<string, string>
    segment_names: Record<string, string>
  }
  navigation: string[]
  campaign_status: Record<string, string>
  campaign_screen: {
    kpis: string[]
    chart: string
    by_segment_columns: string[]
    suggestions_title: string
    suggestion_effect_prefix: string
    history_title: string
    ended_title: string
    ended_reuse: string
    data_level_title: string
    data_level_labels: Record<string, string>
    data_level_hint: string
  }
  adjust_chat: {
    title: string
    placeholder: string
    ask_ambiguous: string
    estimated: string
    table_rows: string[]
    method_note: string
    applied: string
    warnings: Record<string, string>
  }
  config_screen: { intro: string; tabs: string[]; reset: string }
}

export type UiConfig = {
  copy: UiCopy
  flow: { confirm_industry: boolean; allow_custom_audience: boolean; require_replay_before_submit: boolean; agent_can_approve: boolean }
  thresholds: Record<string, number>
  automation: Record<string, number | boolean>
  actions: Record<string, { label: string; change?: string }>
  rules: Record<string, { level: string; title: string; actions?: string[]; effect?: string }>
  data_levels: { key: string; label: string; note: string }[]
}

// GET /api/v1/config: the agent's editable rules (kit knowledge/*.yaml + saved overrides).
export type ConfigField = {
  path: string // "file:dotted.key"
  file: string
  key: string
  kind: 'number' | 'bool'
  default: number | boolean
  value: number | boolean
  changed: boolean
  locked: boolean
  help: string
}

export type ConfigChangeLog = { at: string; path: string; before: unknown; after: unknown; reset: boolean }

export type KnowledgeConfig = {
  kit_version: string
  tabs: { files: string[]; fields: ConfigField[] }[]
  objectives: Record<string, { label: string; eligibility: Record<string, unknown> }>
  history: ConfigChangeLog[]
  changed?: { path: string; before: unknown; after: unknown; reset: boolean }[]
}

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
  objectives: ObjectiveOption[]
  districts: Record<string, string[]>
  age_groups: string[]
  merchants: CatalogMerchant[]
  ui?: UiConfig
}

export type DataTableInfo = {
  name: string
  rows: number
  columns?: string[]
  loaded_at?: string | null
  source?: string | null // "kit" | "import"
  used_by?: string[] // tools / screens that read it
}

export type DataInfo = { source: string; tables: DataTableInfo[] }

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
