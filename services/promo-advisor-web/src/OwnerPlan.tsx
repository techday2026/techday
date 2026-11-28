// "Chủ quán" mode of the plan panel (kit v3.1): a summary card and 3 steps
// ① Chương trình ưu đãi → ② Đối tượng khách hàng → ③ Xem lại & gửi duyệt, in plain words from ui_copy.yaml.
// Numbers are the tools' output; technical tables live in "Nội bộ" mode (PlanPanel).
import { useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import Audience from './Audience'
import { fill, industryNoun, plainWarnings, poolPlain, provided, replayPlain, rrPlain, voucherPlain, type PlainWarning } from './copy'
import { kfmt, num, roundPool } from './format'
import type { Catalog, PanelState, TargetSetName, UiConfig, VoucherOption, Warning } from './types'
import { targetRow, ui } from './workflow'

type Step = 'offer' | 'audience' | 'review'

const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

type Props = {
  state: PanelState
  cfg: UiConfig
  catalog: Catalog | null
  busy: boolean
  warnings: Warning[]
  chosenTarget: TargetSetName
  onChooseTarget: (t: TargetSetName) => void
  ages: string[]
  gender: string
  onSend: (text: string) => void
  onOpenForm: () => void
  onDecide: (decision: 'approve' | 'reject') => void
  deciding: boolean
  onOpenCampaign: () => void
}

function firstStep(s: PanelState): Step {
  if (s.draft) return 'review'
  if (s.target) return 'audience'
  return 'offer'
}

function SummaryCard({ state, cfg, chosenTarget }: Pick<Props, 'state' | 'cfg' | 'chosenTarget'>) {
  const c = cfg.copy
  const plan = state.plan!
  const pv = plan.plan_version_inputs
  const row = targetRow(state, 'P', chosenTarget)
  const stock = plan.primary.vc_stock + (plan.secondary?.vc_stock ?? 0)
  const { have, total } = provided(plan)
  const n = plan.benchmark?.n_campaigns ?? state.benchmark?.n_campaigns ?? 0
  const values = [kfmt(pv.budget_vnd), num(stock), `~${num(plan.totals.redeems)}`, row ? `~${roundPool(row.pool)}` : '—']
  return (
    <section className="card summary" aria-labelledby="sum-h">
      <h2 id="sum-h">{fill(c.summary_card.title, { voucher_text: voucherPlain(plan.primary, c), days: pv.days ?? '—' })}</h2>
      <dl className="sum-numbers">
        {c.summary_card.numbers.map((label, i) => (
          <div key={label} title={i === 3 ? c.summary_card.pool_tooltip : undefined}>
            <dt>{i === 3 ? `${label} (người)` : label}</dt>
            <dd>{values[i]}</dd>
          </div>
        ))}
      </dl>
      <p className="muted-inline">
        {fill(c.summary_card.footnote, {
          n: num(n),
          industry: industryNoun(pv.industry, c),
          confidence: c.confidence[plan.confidence] ?? plan.confidence,
          have,
          total,
        })}
      </p>
    </section>
  )
}

function VoucherPlain({ o, cfg, label }: { o: VoucherOption; cfg: UiConfig; label: string }) {
  const c = cfg.copy
  return (
    <div className={`offer ${o.role === 'primary' ? 'primary-offer' : ''}`}>
      <div className="offer-role">
        {label} · {fill(c.glossary.budget_share, { pct: Math.round(o.budget_share * 100) })}
      </div>
      <b className="offer-title">{voucherPlain(o, c)}</b>
      <ul className="offer-facts">
        <li>
          {num(o.vc_stock)} {c.glossary.vc_stock}
          {o.usage_limit_per_user != null && ` · mỗi khách tối đa ${o.usage_limit_per_user} lần`}
        </li>
        <li>{rrPlain(o.expected_rr, c)}</li>
        <li>
          {fill(c.glossary.expected_redeems, { n: num(o.expected_redeems) })} · {fill(c.glossary.expected_cost, { n: kfmt(o.expected_cost_vnd) })}
        </li>
      </ul>
    </div>
  )
}

function OfferStep({ state, cfg, busy, onSend }: Pick<Props, 'state' | 'cfg' | 'busy' | 'onSend'>) {
  const c = cfg.copy
  const plan = state.plan!
  const pv = plan.plan_version_inputs
  const why = c.objective_why[pv.objective]
  const gpc = plan.primary.gmv_per_cost
  return (
    <>
      <div className="offers">
        <VoucherPlain o={plan.primary} cfg={cfg} label="Ưu đãi chính" />
        {plan.secondary && <VoucherPlain o={plan.secondary} cfg={cfg} label="Ưu đãi phụ" />}
      </div>
      <div className="why">
        <b>Vì sao</b>
        <p>
          {why ? `Cách này ${why}. ` : ''}
          {gpc != null ? `${capitalize(fill(c.glossary.gmv_per_cost, { x: num(gpc * 1000) }))}.` : ''}
        </p>
      </div>
      <div className="quick" role="group" aria-label="Chỉnh nhanh ưu đãi">
        {Object.entries(c.quick_adjust)
          .filter(([k]) => k !== pv.preference)
          .map(([k, label]) => (
            <button key={k} type="button" className="chip" disabled={busy} onClick={() => onSend(ui.preference(k))}>
              {label}
            </button>
          ))}
      </div>
    </>
  )
}

function NoteList({ notes, onAction }: { notes: PlainWarning[]; onAction: (w: PlainWarning) => void }) {
  if (notes.length === 0) return <p className="note ok">Không có điều cần lưu ý.</p>
  return (
    <ul className="plain-notes">
      {notes.map((w) => (
        <li key={w.code}>
          <span>{w.text}</span>
          {w.action && (
            <button type="button" className="link" onClick={() => onAction(w)}>
              {w.action}
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

const DRAFT_STATUS: Record<string, string> = {
  pending_approval: 'Chờ duyệt',
  approved: 'Đã duyệt',
  rejected: 'Đã từ chối',
}

function ReviewStep(props: Props & { notes: PlainWarning[]; onAction: (w: PlainWarning) => void }) {
  const { state, cfg, busy, chosenTarget, onSend, onDecide, deciding, onOpenCampaign } = props
  const c = cfg.copy
  const step = c.steps.find((s) => s.key === 'review')!
  const plan = state.plan!
  const row = targetRow(state, 'P', chosenTarget)
  const rows = targetRow(state, 'S', chosenTarget)
  const needsReplay = cfg.flow.require_replay_before_submit && !state.replay
  const replay = replayPlain(state, c)
  const d = state.draft
  return (
    <>
      <dl className="review">
        <div>
          <dt>Ưu đãi chính</dt>
          <dd>
            {voucherPlain(plan.primary, c)} · {num(plan.primary.vc_stock)} voucher
          </dd>
        </div>
        {plan.secondary && (
          <div>
            <dt>Ưu đãi phụ</dt>
            <dd>
              {voucherPlain(plan.secondary, c)} · {num(plan.secondary.vc_stock)} voucher
            </dd>
          </div>
        )}
        <div>
          <dt>Đối tượng</dt>
          <dd>{row ? `${c.target_sets[chosenTarget].title} · ${poolPlain(row.pool, c)}` : 'Chưa chọn'}</dd>
        </div>
        <div>
          <dt>Dự kiến</dt>
          <dd>
            {row
              ? `${fill(c.glossary.expected_redeems, { n: num(row.expected_redeem + (rows?.expected_redeem ?? 0)) })} · ${fill(c.glossary.expected_cost, { n: kfmt(row.expected_cost + (rows?.expected_cost ?? 0)) })}`
              : `${fill(c.glossary.expected_redeems, { n: num(plan.totals.redeems) })} · ${fill(c.glossary.expected_cost, { n: kfmt(plan.totals.cost_vnd) })}`}
            {' '}/ ngân sách {kfmt(plan.plan_version_inputs.budget_vnd)}
          </dd>
        </div>
      </dl>
      <h4>Cần lưu ý</h4>
      <NoteList notes={props.notes} onAction={props.onAction} />
      {replay.length > 0 && (
        <div className="replay-plain" aria-label="Kết quả chạy thử">
          <ul>
            {replay.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      {!d || d.status === 'rejected' ? (
        <div className="row-actions">
          <button type="button" className="primary" disabled={busy || !row || needsReplay} onClick={() => onSend(ui.finalize(chosenTarget))}>
            {step.primary_button}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => onSend(ui.replay(7))}>
            {step.secondary_button}
          </button>
          {needsReplay && <span className="muted-inline">Cần chạy thử trước khi gửi duyệt.</span>}
          {!row && <span className="muted-inline">Chọn đối tượng ở bước ② trước.</span>}
        </div>
      ) : (
        <section className="draft-plain" aria-labelledby="draft-h">
          <h4 id="draft-h">
            Kế hoạch đã gửi duyệt <span className={`status-pill ${d.status}`}>{DRAFT_STATUS[d.status]}</span>
          </h4>
          <details>
            <summary>Xem bản kế hoạch</summary>
            <div className="md brief">
              <Markdown remarkPlugins={[remarkGfm]}>{d.brief_markdown}</Markdown>
            </div>
          </details>
          {d.status === 'pending_approval' ? (
            <div className="row-actions" role="group" aria-label="Duyệt kế hoạch">
              <button type="button" className="primary" disabled={deciding} onClick={() => onDecide('approve')}>
                Duyệt
              </button>
              <button type="button" className="secondary" disabled={deciding} onClick={() => onDecide('reject')}>
                Từ chối
              </button>
            </div>
          ) : (
            <div className="row-actions">
              <button type="button" className="primary" onClick={onOpenCampaign}>
                Xem chương trình →
              </button>
            </div>
          )}
        </section>
      )}
    </>
  )
}

export default function OwnerPlan(props: Props) {
  const { state, cfg, warnings, onChooseTarget, onSend, onOpenForm } = props
  const c = cfg.copy
  const [open, setOpen] = useState<Step>(() => firstStep(state))
  const notes = plainWarnings(warnings, state.plan, c)

  function onAction(w: PlainWarning) {
    if (['AOV_DEFAULT', 'MARGIN_ASSUMED', 'INDUSTRY_OVERALL', 'LOCATION_FALLBACK_CITY'].includes(w.code)) onOpenForm()
    else if (w.code === 'MIN_SPEND_HIGH') onSend(ui.lowerMinSpend())
    else if (w.action === 'Mở rộng đối tượng') onChooseTarget('broad')
    else setOpen('audience')
  }

  if (!state.plan) return null
  const ok: Record<Step, boolean> = { offer: true, audience: state.target != null, review: state.draft != null }
  return (
    <>
      <SummaryCard state={state} cfg={cfg} chosenTarget={props.chosenTarget} />
      <ol className="steps3">
        {c.steps.map((s, i) => {
          const isOpen = open === s.key
          return (
            <li key={s.key} className={`step3 card ${isOpen ? 'open' : ''}`}>
              <h3>
                <button type="button" className="step-head" aria-expanded={isOpen} onClick={() => setOpen(s.key)}>
                  <span className={`n ${ok[s.key] && !isOpen ? 'done' : ''}`}>{ok[s.key] && !isOpen ? '✓' : '①②③'[i]}</span>
                  {s.title}
                </button>
              </h3>
              {isOpen && (
                <div className="step-body">
                  {s.key === 'offer' && <OfferStep {...props} />}
                  {s.key === 'audience' && (
                    <Audience
                      state={state}
                      cfg={cfg}
                      catalog={props.catalog}
                      busy={props.busy}
                      chosen={props.chosenTarget}
                      onChoose={onChooseTarget}
                      ages={props.ages}
                      gender={props.gender}
                      onSend={onSend}
                    />
                  )}
                  {s.key === 'review' && <ReviewStep {...props} notes={notes} onAction={onAction} />}
                  {s.next_button && (
                    <div className="step-next">
                      <button type="button" className="secondary" onClick={() => setOpen(c.steps[i + 1].key)}>
                        {s.next_button}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {open !== 'review' && notes.length > 0 && (
        <section className="card" aria-labelledby="notes-h">
          <h3 id="notes-h">Cần lưu ý</h3>
          <NoteList notes={notes} onAction={onAction} />
        </section>
      )}
    </>
  )
}
