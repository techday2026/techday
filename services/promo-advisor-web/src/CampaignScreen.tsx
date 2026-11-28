// "Chương trình" screen (kit v3.2): follow the running campaign day by day, read the assistant's
// suggestions (monitor_campaign), estimate a change in chat (estimate_campaign_change) and apply it.
// Applying is the human's click on a button (POST .../campaign/actions); the agent never applies anything.
import { useEffect, useState } from 'react'
import { ConflictError, UnauthorizedError, campaignAction, getCampaign, updateCampaign } from './api'
import CampaignControls, { HourlyStats } from './CampaignControls'
import UsageChart from './UsageChart'
import { fill, voucherPlain } from './copy'
import { OBJECTIVE_LABEL, SEGMENT_LABEL, dec, kfmt, num, vnd } from './format'
import type { CampaignUpdate, CampaignView, Estimate, PanelState, Projection, UiConfig } from './types'

type Props = {
  conversationId: string | null
  // which campaign of the conversation (an approved draft); null = the current one
  draftId: string | null
  state: PanelState
  cfg: UiConfig
  busy: boolean
  internal: boolean
  onApplied: (label: string, view: CampaignView) => void
  onSessionExpired: () => void
  onPlanNew: (days: number) => void
  onBack: () => void
  onEdit: (draftId: string, about: string) => void
}

const LEVEL_ICON: Record<string, string> = { r: '!', w: '!', g: '✓', i: 'i' }

function Chart({ v, cfg }: { v: CampaignView; cfg: UiConfig }) {
  const r = v.replay
  const plan = (r.plan?.forecast_redeems_total ?? 0) / Math.max(1, v.duration_days)
  const changed = [...new Set(v.campaign.applied.filter(a => !['pause', 'resume', 'end'].includes(a.action)).map(a => a.day))]
  const values = Array.from({ length: v.duration_days }, (_, i) => ({ label: String(i + 1), value: r.days.find(d => d.day === i + 1)?.redeems ?? 0 }))
  return <figure className="camp-chart">
    <UsageChart values={values} xLabel="Ngày" label={cfg.copy.campaign_screen.chart} forecast={plan} changes={changed} />
    <figcaption className="muted-inline">Cột: lượt dùng từng ngày · nét đứt: kế hoạch ~{num(Math.round(plan))} lượt/ngày.</figcaption>
  </figure>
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
    <div className="estimate">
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
  const { conversationId, state, cfg, busy, onSessionExpired } = props
  const c = cfg.copy
  const cs = c.campaign_screen
  const [day, setDay] = useState(7)
  const [view, setView] = useState<CampaignView | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [discarded, setDiscarded] = useState<Estimate | null>(null)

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
  }, [conversationId, props.draftId, day, onSessionExpired])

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

  async function update(changes: CampaignUpdate, nextDay = view?.day ?? day) {
    if (!conversationId || !view) return
    setApplying(true)
    try {
      const next = await updateCampaign(conversationId, view.campaign.draft_id, nextDay, changes)
      setView(next)
      setDay(next.day)
      setError(null)
      setNotice(changes.advance ? null : changes.scenario ? 'Đã chạy lại mô phỏng từ ngày 1.' : 'Đã lưu dữ liệu chương trình.')
      // An estimate made before resetting the scenario must no longer be offered for application.
      if (changes.scenario) setDiscarded(state.estimate ?? null)
    } catch (err) {
      if (err instanceof UnauthorizedError) onSessionExpired()
      else setError(err instanceof ConflictError ? err.message : 'Không lưu được. Thử lại.')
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
  // the open estimate, only on the campaign it was made for
  const estFor = state.estimate?.draft_id ?? state.campaign?.draft_id
  const est = state.estimate && state.estimate !== discarded && !ended && estFor === view.campaign.draft_id ? state.estimate : null
  const kpis: [string, string, string][] = [
    ['Lượt dùng voucher', num(f.redeems_actual), `Kế hoạch đến ngày ${view.day}: ${num(f.redeems_forecast)} lượt`],
    ['Ngân sách đã dùng', kfmt(spent), `${Math.round(r.signals.budget_used_pct)}% trên ${kfmt(r.plan?.planned_budget ?? 0)}`],
    ['Chi phí mỗi lượt', vnd(cpu), `Kế hoạch ~${vnd(r.plan?.effective_discount ?? 0)}`],
    ['Giá trị đơn có voucher', kfmt(gmv), 'Tổng giá trị đơn, không phải doanh thu tăng thêm'],
  ]
  const objective = view.overview?.objective
  const title = view.overview?.option ? voucherPlain(view.overview.option, c) : 'Chương trình đang theo dõi'

  return (
    <div className="campaign">
      <div className="campaign-top-actions">
        {back}
        <button type="button" className="secondary small" onClick={() => props.onEdit(view.campaign.draft_id,
          `${c.campaign_status[view.campaign.status].toLowerCase()}, ngày ${view.day}/${view.duration_days}, ${f.redeems_actual}/${f.redeems_forecast} lượt dùng`)}>
          Chỉnh kế hoạch (phiên mới)
        </button>
      </div>
      {notice && <p className="note ok" role="status">✓ {notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <section className="campaign-summary" aria-labelledby="camp-h">
        <div className="camp-head">
          <div className="campaign-heading">
            <span className="campaign-code">{view.campaign.draft_id}</span>
            <div className="campaign-meta">
              <span className={`status-pill ${view.campaign.status}`}>{c.campaign_status[view.campaign.status]}</span>
              {r.data_origin === 'mock' && <span className="badge">Dữ liệu mô phỏng</span>}
            </div>
            <h2 id="camp-h">{title}</h2>
            <p>{objective ? `${OBJECTIVE_LABEL[objective] ?? objective} · ` : ''}{view.duration_days} ngày</p>
          </div>
          {!ended && <div className="campaign-header-actions" role="group" aria-label="Thao tác chương trình">
            <button type="button" className="secondary" disabled={applying || busy}
              onClick={() => void act(view.campaign.status === 'running' ? 'pause' : 'resume')}>
              {view.campaign.status === 'running' ? cfg.actions.pause.label : cfg.actions.resume.label}
            </button>
            <button type="button" className="secondary" disabled={applying || busy} onClick={() => void act('end')}>Kết thúc chương trình</button>
          </div>}
        </div>
        <div className="kpis">
          {kpis.map(([label, value, hint]) => <div key={label} className="kpi">
            <div className="kpi-label">{label}</div><div className="kpi-value">{value}</div><div className="kpi-hint">{hint}</div>
          </div>)}
        </div>
      </section>
      <div className="campaign-body">
          {est && <section className="card" aria-labelledby="adj-h">
            <h3 id="adj-h">Ước tính chỉnh</h3>
            <EstimateTable e={est} cfg={cfg} applying={applying} onApply={() => void act('apply_estimate')} onDiscard={() => setDiscarded(est)} />
          </section>}

        <div className="campaign-analysis">
          <section className="card" aria-labelledby="daily-h">
            <div className="campaign-section-head">
              <h3 id="daily-h">Lượt dùng theo ngày</h3>
              <div className="day-step" role="group" aria-label="Ngày đang xem">
                <button type="button" className="secondary small" aria-label="Ngày trước" disabled={applying || busy || view.day <= 1 || ended} onClick={() => setDay(view.day - 1)}>‹</button>
                <span>Ngày {view.day}/{view.duration_days}</span>
                <button type="button" className="secondary small" aria-label="Ngày sau" disabled={applying || busy || view.day >= view.duration_days || ended} onClick={() => void update({ advance: true }, view.day + 1)}>›</button>
              </div>
            </div>
            <Chart v={view} cfg={cfg} />
            {view.projection && !ended && <p className="muted-inline">Dự kiến sau khi chỉnh: ~{num(view.projection.total_redeems)} lượt · {kfmt(view.projection.total_cost_vnd)} / {kfmt(view.projection.budget_vnd)}.</p>}
          </section>
        <aside className="campaign-aside" aria-label="Đề xuất và quyết định">
          {ended ? <section className="card" aria-labelledby="end-h">
            <h3 id="end-h">{fill(cs.ended_title, { days: view.duration_days })}</h3>
            <p>{num(f.redeems_actual)} lượt dùng · chi phí {kfmt(spent)}. Dùng kết quả này để chuẩn bị chương trình tiếp theo.</p>
            <button type="button" className="primary" disabled={busy} onClick={() => props.onPlanNew(view.duration_days)}>{cs.ended_reuse}</button>
          </section> : <section className="card" aria-labelledby="sug-h">
            <div className="campaign-section-head"><h3 id="sug-h">{cs.suggestions_title}</h3></div>
            {view.monitor.suggestions.length === 0 ? <p className="muted-inline">{view.campaign.status === 'paused' ? 'Chương trình đang tạm dừng.' : 'Chưa có đề xuất điều chỉnh.'}</p> :
              <ul className="suggestions">{view.monitor.suggestions.map(suggestion => <li key={suggestion.key} className={`sug ${suggestion.level}`}>
                <span className="sug-icon" aria-hidden="true">{LEVEL_ICON[suggestion.level]}</span>
                <div><b>{suggestion.title}</b><p>{suggestion.why}</p>
                  {suggestion.effect && <p className="muted-inline">{suggestion.effect}</p>}
                  {suggestion.actions.length > 0 && <div className="row-actions">{suggestion.actions.map(action =>
                    <button key={action} type="button" className="secondary small" disabled={applying || busy} onClick={() => void act(action)}>{cfg.actions[action]?.label ?? action}</button>
                  )}</div>}
                  {props.internal && <code className="int-code">{suggestion.key}</code>}
                </div>
              </li>)}</ul>}
          </section>}
        </aside>
        </div>
          <section className="card" aria-labelledby="segments-h">
            <div className="campaign-section-head"><h3 id="segments-h">Hiệu quả theo nhóm khách</h3></div>
            <div className="table-wrap"><table>
              <thead><tr><th>Nhóm khách</th><th className="num">Đã gửi</th><th className="num">Đã dùng</th><th className="num">Tỷ lệ dùng</th></tr></thead>
              <tbody>{r.signals.segments.map(segment => <tr key={segment.segment}>
                <td>{SEGMENT_LABEL[segment.segment] ?? segment.segment}</td>
                <td className="num">{segment.delivery < 100 ? '<100' : num(segment.delivery)}</td>
                <td className="num">{num(segment.redeems)}</td>
                <td className="num">{segment.conv_rate == null ? '—' : `${(segment.conv_rate * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`}</td>
              </tr>)}</tbody>
            </table></div>
          </section>
          <HourlyStats view={view} />
          <section className="card" aria-labelledby="hist-h">
            <div className="campaign-section-head"><h3 id="hist-h">{cs.history_title}</h3></div>
            {view.campaign.applied.length === 0 ? <p className="muted-inline">Chưa có điều chỉnh.</p> : <ol className="change-log">
              {view.campaign.applied.map((change, i) => <li key={i}>
                <b>Ngày {change.day}</b> · {change.label}
                {change.after && <span className="muted-inline"> → dự kiến ~{num(change.after.total_redeems)} lượt · ~{kfmt(change.after.total_cost_vnd)}</span>}
              </li>)}
            </ol>}
          </section>
      </div>
      <details className="campaign-data-fold">
        <summary>Dữ liệu bổ sung & mô phỏng</summary>
        <CampaignControls view={view} internal={props.internal} busy={applying || busy} onUpdate={update} />
        <ol className="levels">{view.data_levels.map(level => <li key={level.key} className={level.on ? 'on' : ''}>
          <span className="lvl-mark" aria-hidden="true">{level.on ? '✓' : '○'}</span>
          <div><b>{level.label}</b><span className="visually-hidden">{level.on ? ' (đã có)' : ' (chưa có)'}</span><p className="muted-inline">{level.note}</p></div>
        </li>)}</ol>
      </details>
    </div>
  )
}
