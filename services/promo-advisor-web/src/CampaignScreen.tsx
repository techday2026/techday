// "Chương trình" screen (kit v3.2): follow the running campaign day by day, read the assistant's
// suggestions (monitor_campaign), estimate a change in chat (estimate_campaign_change) and apply it.
// Applying is the human's click on a button (POST .../campaign/actions); the agent never applies anything.
import { useEffect, useState, type FormEvent } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ConflictError, UnauthorizedError, campaignAction, getCampaign } from './api'
import { fill } from './copy'
import { SEGMENT_LABEL, dec, kfmt, num, vnd } from './format'
import type { CampaignView, Estimate, PanelState, Projection, UiConfig } from './types'
import { ui } from './workflow'

type Props = {
  conversationId: string | null
  // which campaign of the conversation (an approved draft); null = the current one
  draftId: string | null
  state: PanelState
  cfg: UiConfig
  busy: boolean
  internal: boolean
  onSend: (text: string) => void
  onApplied: (label: string, view: CampaignView) => void
  onSessionExpired: () => void
  onPlanNew: (days: number) => void
  onBack: () => void
  onChat: () => void
  // Latest agent message: shown under the adjust box after the owner asks for a change here.
  lastReply: { id: number; text: string; pending?: boolean; error?: string } | null
}

const LEVEL_ICON: Record<string, string> = { r: '!', w: '!', g: '✓', i: 'i' }

function Chart({ v, cfg }: { v: CampaignView; cfg: UiConfig }) {
  const r = v.replay
  const W = 420
  const H = 110
  const plan = (r.plan?.forecast_redeems_total ?? 0) / Math.max(1, v.duration_days)
  const max = Math.max(...r.days.map((d) => d.redeems), plan, 1) * 1.15
  const bw = W / v.duration_days
  const y = (n: number) => H - (n / max) * H
  const changed = [...new Set(v.campaign.applied.filter((a) => !['pause', 'resume', 'end'].includes(a.action)).map((a) => a.day))]
  return (
    <figure className="camp-chart">
      <svg viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label={cfg.copy.campaign_screen.chart}>
        {r.days.map((d, i) => (
          <rect key={d.day} x={i * bw + 2} y={y(d.redeems)} width={bw - 4} height={H - y(d.redeems)} rx={2} className="bar-fill">
            <title>
              Ngày {d.day}: {d.redeems} lượt
            </title>
          </rect>
        ))}
        {plan > 0 && <line x1={0} x2={W} y1={y(plan)} y2={y(plan)} className="plan-line" />}
        {changed.map((d) => (
          <line key={d} x1={d * bw} x2={d * bw} y1={0} y2={H} className="change-line">
            <title>Đã chỉnh ngày {d}</title>
          </line>
        ))}
        {Array.from({ length: v.duration_days }, (_, i) => (
          <text key={i} x={i * bw + bw / 2} y={H + 12} fontSize={8.5} textAnchor="middle" className="axis-text">
            {i + 1}
          </text>
        ))}
      </svg>
      <figcaption className="muted-inline">{cfg.copy.campaign_screen.chart}</figcaption>
    </figure>
  )
}

function EstimateTable({ e, cfg, onApply, onDiscard, applying }: { e: Estimate; cfg: UiConfig; onApply: () => void; onDiscard: () => void; applying: boolean }) {
  const a = cfg.copy.adjust_chat
  const voucher = (v: Estimate['voucher_before']) =>
    v.voucher_type === 'percent_with_cap'
      ? `Giảm ${Math.round((v.discount_pct ?? 0) * 100)}% tối đa ${vnd(v.cap_amount)}, đơn từ ${vnd(v.min_spend)}`
      : `Giảm ${vnd(v.discount_amount)}, đơn từ ${vnd(v.min_spend)}`
  const exhaust = (p: Projection) => (p.budget_exhausted_day ? `Ngày ${p.budget_exhausted_day}` : 'Không hết')
  const delta = (x: number, y: number, f: (n: number) => string) => (y === x ? '—' : `${y > x ? '+' : ''}${f(y - x)}`)
  const b = e.before
  const f = e.after
  const rows: [string, string, string, string][] = [
    [a.table_rows[0], voucher(e.voucher_before), voucher(e.voucher_after), ''],
    [a.table_rows[1], kfmt(b.budget_vnd), kfmt(f.budget_vnd), delta(b.budget_vnd, f.budget_vnd, kfmt)],
    [a.table_rows[2], dec(b.daily), dec(f.daily), delta(b.daily, f.daily, (n) => dec(n))],
    [a.table_rows[3], num(b.total_redeems), num(f.total_redeems), delta(b.total_redeems, f.total_redeems, num)],
    [a.table_rows[4], kfmt(b.total_cost_vnd), kfmt(f.total_cost_vnd), delta(b.total_cost_vnd, f.total_cost_vnd, kfmt)],
    [a.table_rows[5], vnd(b.cost_per_redeem_vnd), vnd(f.cost_per_redeem_vnd), delta(b.cost_per_redeem_vnd, f.cost_per_redeem_vnd, vnd)],
    [a.table_rows[6], exhaust(b), exhaust(f), ''],
  ]
  return (
    <div className="estimate" aria-label="Ước tính chỉnh">
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th />
              <th>Hiện tại</th>
              <th>Sau khi chỉnh</th>
              <th className="num">Chênh</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, x, y, d]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>{x}</td>
                <td>
                  <b>{y}</b>
                </td>
                <td className="num">{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {e.warnings.length > 0 && (
        <ul className="plain-notes">
          {e.warnings.map((w) => (
            <li key={w.code}>{a.warnings[w.code] ? fill(a.warnings[w.code], { pct: 80 }) : w.message}</li>
          ))}
        </ul>
      )}
      <p className="muted-inline">{a.method_note}</p>
      <div className="row-actions">
        <button type="button" className="primary" disabled={applying} onClick={onApply}>
          Áp dụng
        </button>
        <button type="button" className="secondary" disabled={applying} onClick={onDiscard}>
          Bỏ
        </button>
      </div>
    </div>
  )
}

export default function CampaignScreen(props: Props) {
  const { conversationId, state, cfg, busy, onSend, onSessionExpired } = props
  const c = cfg.copy
  const cs = c.campaign_screen
  const [day, setDay] = useState(7)
  const [view, setView] = useState<CampaignView | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [ask, setAsk] = useState('')
  const [asked, setAsked] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [discarded, setDiscarded] = useState<Estimate | null>(null)
  const status = state.campaign?.status
  const appliedCount = state.campaign?.applied.length ?? 0

  useEffect(() => {
    if (!conversationId) return
    const controller = new AbortController()
    getCampaign(conversationId, day, props.draftId, controller.signal)
      .then((v) => {
        setView(v)
        setError(null)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else setError('Không tải được số liệu chương trình. Thử lại.')
      })
    return () => controller.abort()
  }, [conversationId, props.draftId, day, status, appliedCount, onSessionExpired])

  async function act(action: string) {
    if (!conversationId || !view) return
    setApplying(true)
    try {
      const v = await campaignAction(conversationId, action, view.day, view.campaign.draft_id)
      setView(v)
      setError(null)
      if (v.entry) {
        props.onApplied(v.entry.label, v)
        setNotice(fill(c.adjust_chat.applied, { day: v.entry.day, change: v.entry.label.toLowerCase() }))
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) onSessionExpired()
      else setError(err instanceof ConflictError ? err.message : 'Không áp dụng được. Thử lại.')
    } finally {
      setApplying(false)
    }
  }

  const back = (
    <button type="button" className="link back" onClick={props.onBack}>
      ← Tất cả chương trình
    </button>
  )
  if (view === undefined) return <p className="muted">Đang tải chương trình…</p>
  if (view === null) {
    return (
      <div className="empty">
        {back}
        <b>Chưa có chương trình nào đang chạy</b>
        <p className="muted">Gửi duyệt kế hoạch ở bước ③, người duyệt bấm Duyệt thì chương trình bắt đầu chạy.</p>
      </div>
    )
  }

  const r = view.replay
  const f = r.forecast_vs_actual
  const spent = r.days.reduce((a, d) => a + d.cost_vnd, 0)
  const gmv = r.days.reduce((a, d) => a + (d.gmv_vnd ?? 0), 0)
  const cpu = f.redeems_actual ? spent / f.redeems_actual : 0
  const ended = view.campaign.status === 'ended'
  const est = state.estimate && state.estimate !== discarded && !ended ? state.estimate : null
  const kpis: [string, string, string][] = [
    [cs.kpis[0], `${num(f.redeems_actual)} / ${num(f.redeems_forecast)}`, `${Math.round((r.signals.pace_vs_plan ?? 0) * 100)}% kế hoạch`],
    [cs.kpis[1], `${Math.round(r.signals.budget_used_pct)}%`, `${kfmt(spent)} / ${kfmt(r.plan?.planned_budget ?? 0)}`],
    [cs.kpis[2], vnd(cpu), `kế hoạch ~${vnd(r.plan?.effective_discount ?? 0)}`],
    [cs.kpis[3], num(f.redeems_actual), gmv ? `tổng giá trị đơn ~${kfmt(gmv)}` : ''],
  ]

  function submitAsk(e: FormEvent) {
    e.preventDefault()
    const t = ask.trim()
    if (!t) return
    setDiscarded(null)
    onSend(ui.adjustCampaign(t, view!.day))
    setAsk('')
    setAsked(true)
  }

  return (
    <div className="campaign">
      {back}
      {notice && (
        <p className="note ok" role="status">
          ✓ {notice}
        </p>
      )}
      <section className="card" aria-labelledby="camp-h">
        <div className="camp-head">
          <h2 id="camp-h">{ended ? fill(cs.ended_title, { days: view.duration_days }) : 'Chương trình đang theo dõi'}</h2>
          <span className={`status-pill ${view.campaign.status}`}>{c.campaign_status[view.campaign.status]}</span>
          <span className="topbar-spacer" />
          <button type="button" className="secondary small" onClick={props.onChat}>
            Chat tiếp
          </button>
          {!ended && (
            <div className="day-step" role="group" aria-label="Ngày đang xem">
              <button type="button" className="secondary small" aria-label="Ngày trước" disabled={view.day <= 1} onClick={() => setDay(view.day - 1)}>
                ‹
              </button>
              <span>
                Ngày {view.day}/{view.duration_days}
              </span>
              <button type="button" className="secondary small" aria-label="Ngày sau" disabled={view.day >= view.duration_days} onClick={() => setDay(view.day + 1)}>
                ›
              </button>
            </div>
          )}
        </div>
        <div className="kpis">
          {kpis.map(([label, value, hint]) => (
            <div key={label} className="kpi">
              <div className="kpi-label">{label}</div>
              <div className="kpi-value">{value}</div>
              {hint && <div className="kpi-hint">{hint}</div>}
            </div>
          ))}
        </div>
        {view.projection && !ended && (
          <p className="muted-inline">
            Dự kiến cả kỳ sau khi chỉnh: ~{num(view.projection.total_redeems)} lượt dùng · ~{kfmt(view.projection.total_cost_vnd)} /{' '}
            {kfmt(view.projection.budget_vnd)}
          </p>
        )}
        <Chart v={view} cfg={cfg} />
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {cs.by_segment_columns.map((h, i) => (
                  <th key={h} className={i ? 'num' : ''}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.signals.segments.map((s) => (
                <tr key={s.segment}>
                  <td>{SEGMENT_LABEL[s.segment] ?? s.segment}</td>
                  <td className="num">{s.delivery < 100 ? '<100' : num(s.delivery)}</td>
                  <td className="num">{num(s.redeems)}</td>
                  <td className="num">{s.conv_rate == null ? '—' : `~${Math.round(s.conv_rate * 100)} dùng`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!ended && (
          <div className="row-actions">
            {view.campaign.status === 'running' ? (
              <button type="button" className="secondary" disabled={applying} onClick={() => void act('pause')}>
                {cfg.actions.pause.label}
              </button>
            ) : (
              <button type="button" className="secondary" disabled={applying} onClick={() => void act('resume')}>
                {cfg.actions.resume.label}
              </button>
            )}
            <button type="button" className="secondary" disabled={applying} onClick={() => void act('end')}>
              Kết thúc chương trình
            </button>
          </div>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>

      {ended ? (
        <section className="card" aria-labelledby="end-h">
          <h3 id="end-h">{fill(cs.ended_title, { days: view.duration_days })}</h3>
          <p>
            {num(f.redeems_actual)} lượt dùng, kế hoạch {num(f.redeems_forecast)} · tiêu {kfmt(spent)} · ~{vnd(cpu)} mỗi lượt dùng. Lịch sử chương trình được giữ lại để
            so sánh cho lần sau.
          </p>
          <button type="button" className="primary" disabled={busy} onClick={() => props.onPlanNew(view.duration_days)}>
            {cs.ended_reuse}
          </button>
        </section>
      ) : (
        <>
          <section className="card" aria-labelledby="sug-h">
            <h3 id="sug-h">{cs.suggestions_title}</h3>
            {view.monitor.suggestions.length === 0 ? (
              <p className="muted">Chương trình đang tạm dừng: chưa có đề xuất.</p>
            ) : (
              <ul className="suggestions">
                {view.monitor.suggestions.map((s) => (
                  <li key={s.key} className={`sug ${s.level}`}>
                    <span className="sug-icon" aria-hidden="true">
                      {LEVEL_ICON[s.level]}
                    </span>
                    <div>
                      <b>{s.title}</b>
                      <p>{s.why}</p>
                      {s.effect && (
                        <p className="muted-inline">
                          {cs.suggestion_effect_prefix}
                          {s.effect}
                        </p>
                      )}
                      {s.actions.length > 0 && (
                        <div className="row-actions">
                          {s.actions.map((a) => (
                            <button key={a} type="button" className="secondary small" disabled={applying} onClick={() => void act(a)}>
                              {cfg.actions[a]?.label ?? a}
                            </button>
                          ))}
                        </div>
                      )}
                      {props.internal && <code className="int-code">{s.key}</code>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card" aria-labelledby="adj-h">
            <h3 id="adj-h">{c.adjust_chat.title}</h3>
            {view.is_current === false ? (
              <p className="muted">
                Trợ lý chỉ ước tính cho chương trình mới nhất của phiên này. Với chương trình này, dùng các đề xuất ở trên hoặc tạm dừng / kết thúc.
              </p>
            ) : (
              <>
            <form className="adjust" onSubmit={submitAsk}>
              <label className="visually-hidden" htmlFor="adjust-input">
                {c.adjust_chat.title}
              </label>
              <input id="adjust-input" value={ask} placeholder={c.adjust_chat.placeholder} maxLength={300} onChange={(e) => setAsk(e.target.value)} />
              <button type="submit" className="secondary" disabled={busy || !ask.trim() || view.campaign.status !== 'running'}>
                Ước tính
              </button>
            </form>
            {asked && props.lastReply && (
              <div className="adjust-reply" role="status" aria-live="polite" aria-label="Trả lời của trợ lý">
                {props.lastReply.pending && !props.lastReply.text ? (
                  <p className="muted-inline">Trợ lý đang ước tính…</p>
                ) : (
                  <div className="md">
                    <Markdown remarkPlugins={[remarkGfm]}>{props.lastReply.text}</Markdown>
                  </div>
                )}
                {props.lastReply.error && <p className="error">{props.lastReply.error}</p>}
              </div>
            )}
            {est && (
              <EstimateTable
                e={est}
                cfg={cfg}
                applying={applying}
                onApply={() => void act('apply_estimate')}
                onDiscard={() => setDiscarded(est)}
              />
            )}
              </>
            )}
          </section>
        </>
      )}

      <section className="card" aria-labelledby="hist-h">
        <h3 id="hist-h">{cs.history_title}</h3>
        {view.campaign.applied.length === 0 ? (
          <p className="muted">Chưa chỉnh gì.</p>
        ) : (
          <ol className="change-log">
            {view.campaign.applied.map((a, i) => (
              <li key={i}>
                <b>Ngày {a.day}</b> · {a.label}
                {a.after && (
                  <span className="muted-inline">
                    {' '}
                    → dự kiến ~{num(a.after.total_redeems)} lượt · ~{kfmt(a.after.total_cost_vnd)}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="card" aria-labelledby="lvl-h">
        <h3 id="lvl-h">{cs.data_level_title}</h3>
        <ol className="levels">
          {view.data_levels.map((l) => (
            <li key={l.key} className={l.on ? 'on' : ''}>
              <span className="lvl-mark" aria-hidden="true">
                {l.on ? '✓' : '○'}
              </span>
              <div>
                <b>
                  {cs.data_level_labels[l.key] ?? l.label} · {l.label}
                </b>
                <span className="visually-hidden">{l.on ? ' (đã có)' : ' (chưa có)'}</span>
                <p className="muted-inline">{l.note}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="muted-inline">{cs.data_level_hint}</p>
      </section>
    </div>
  )
}
