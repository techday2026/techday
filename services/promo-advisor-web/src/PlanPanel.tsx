import { useState, type FormEvent } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  CONFIDENCE_LABEL,
  FIELD_LABEL,
  OBJECTIVE_LABEL,
  SEGMENT_LABEL,
  VOUCHER_TYPE_LABEL,
  num,
  pct,
  roundPool,
  vnd,
  voucherTitle,
} from './format'
import type { Field, PanelState, Plan, TargetSetName, VoucherOption, Warning } from './types'

type Props = {
  state: PanelState
  busy: boolean
  chosenTarget: TargetSetName
  onChooseTarget: (t: TargetSetName) => void
  onSend: (text: string) => void
  onDecide: (decision: 'approve' | 'reject') => void
  deciding: boolean
}

const TARGET_SETS: { key: TargetSetName; label: string; hint: string }[] = [
  { key: 'narrow', label: 'Hẹp', hint: 'tệp nóng nhất, ít người' },
  { key: 'recommended', label: 'Đề xuất', hint: 'cân bằng quy mô và chuyển đổi' },
  { key: 'broad', label: 'Rộng', hint: 'phủ cả khu vực' },
]
const HIGHLIGHT = new Set(['MOCK_SOURCE', 'REPLAY_MOCK'])
const PREFERENCES = [
  { key: 'balanced', label: 'Cân bằng' },
  { key: 'roi', label: 'Ưu tiên ROI' },
  { key: 'growth', label: 'Ưu tiên tăng trưởng' },
]

function Roles() {
  return (
    <div className="roles card">
      <div>
        <h3>Agent làm</h3>
        <p>Hiểu yêu cầu, tra benchmark, thiết kế và chấm điểm voucher, tính tệp khách, đọc replay, soạn bản nháp.</p>
      </div>
      <div>
        <h3>Bạn quyết</h3>
        <p>Xác nhận ngành, bổ sung thông tin, chọn ưu tiên và tệp, áp dụng đề xuất chỉnh, chốt plan, duyệt bản nháp.</p>
      </div>
    </div>
  )
}

function Empty() {
  return (
    <div className="empty">
      <b>Plan khuyến mãi sẽ hiện ở đây</b>
      <p className="muted">Mô tả mục tiêu ở khung chat, agent sẽ gọi tool và lên plan.</p>
      <ol className="steps">
        <li>Hiểu yêu cầu</li>
        <li>Benchmark ngành</li>
        <li>Thiết kế voucher</li>
        <li>Tệp khách</li>
        <li>Replay 7 ngày</li>
        <li>Bản nháp, bạn duyệt</li>
      </ol>
    </div>
  )
}

function IndustryConfirm({ state, busy, onSend }: Pick<Props, 'state' | 'busy' | 'onSend'>) {
  const r = state.industry_resolution
  if (!r || r.status !== 'suggested') return null
  const confirmed = state.plan?.profile.merchant.industry as Field | undefined
  if (confirmed && confirmed.source === 'declared') return null
  return (
    <section className="card attention" aria-labelledby="industry-h">
      <h3 id="industry-h">Xác nhận ngành</h3>
      <p className="muted">Ngành bạn nói chưa có trong 5 ngành của kit. Agent gợi ý ngành gần nhất, bạn chọn:</p>
      <div className="quick">
        {r.candidates.map((c) => (
          <button
            key={c.industry}
            type="button"
            className="chip"
            disabled={busy}
            onClick={() => onSend(`[UI] Xác nhận ngành: ${c.label} (${c.industry})`)}
          >
            {c.label} <span className="muted-inline">· {c.reason}</span>
          </button>
        ))}
        <button
          type="button"
          className="chip neutral"
          disabled={busy}
          onClick={() => onSend('[UI] Không ngành nào đúng: dùng benchmark tổng mọi ngành (overall)')}
        >
          Không ngành nào đúng
        </button>
      </div>
    </section>
  )
}

function fieldChips(plan: Plan) {
  const entries = Object.entries(plan.profile.business).filter(([k]) => k in FIELD_LABEL)
  return entries.map(([k, f]) => {
    const cls = f.source === 'declared' || f.source === 'data' ? 'chip-ok' : f.source === 'industry_default' ? 'chip-assumed' : 'chip-missing'
    const mark = cls === 'chip-ok' ? '✓' : cls === 'chip-assumed' ? '≈' : '?'
    return (
      <span key={k} className={`field-chip ${cls}`}>
        {mark} {FIELD_LABEL[k]}
      </span>
    )
  })
}

function InfoForm({ busy, onSend }: Pick<Props, 'busy' | 'onSend'>) {
  const [aov, setAov] = useState('')
  const [margin, setMargin] = useState('')
  const [stores, setStores] = useState('')
  function submit(e: FormEvent) {
    e.preventDefault()
    const parts = []
    if (aov) parts.push(`AOV ${aov}đ`)
    if (margin) parts.push(`margin ${margin}%`)
    if (stores) parts.push(`${stores} cửa hàng`)
    if (parts.length) onSend(`[UI] Bổ sung thông tin: ${parts.join(', ')}. Tính lại plan và cho biết khác gì bản trước.`)
  }
  return (
    <form className="info-form" onSubmit={submit} aria-label="Bổ sung thông tin merchant">
      <label>
        AOV (đ)
        <input inputMode="numeric" value={aov} onChange={(e) => setAov(e.target.value.replace(/[^\d]/g, ''))} />
      </label>
      <label>
        Margin (%)
        <input inputMode="numeric" value={margin} onChange={(e) => setMargin(e.target.value.replace(/[^\d.]/g, ''))} />
      </label>
      <label>
        Số cửa hàng
        <input inputMode="numeric" value={stores} onChange={(e) => setStores(e.target.value.replace(/[^\d]/g, ''))} />
      </label>
      <button type="submit" className="secondary" disabled={busy || !(aov || margin || stores)}>
        Cập nhật plan
      </button>
    </form>
  )
}

function PlanHeader({ state, busy, onSend }: Pick<Props, 'state' | 'busy' | 'onSend'>) {
  const plan = state.plan!
  const pv = plan.plan_version_inputs
  const c = plan.input_completeness_pct
  const tone = c >= 75 ? 'good' : c >= 50 ? 'mid' : 'low'
  return (
    <section className="card" aria-labelledby="plan-h">
      <div className="plan-head">
        <div>
          <h2 id="plan-h">
            Plan v{state.plan_version} · {OBJECTIVE_LABEL[pv.objective] ?? pv.objective}
          </h2>
          <p className="muted">
            {pv.industry} · {pv.scale} · ngân sách {vnd(pv.budget_vnd)} · {pv.days ?? '—'} ngày ·{' '}
            {PREFERENCES.find((p) => p.key === pv.preference)?.label}
          </p>
        </div>
        <div className="completeness">
          <div className="completeness-label">
            <span>Độ đầy đủ thông tin</span>
            <b>{c}%</b>
          </div>
          <div className={`bar ${tone}`} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={c} aria-label="Độ đầy đủ thông tin">
            <i style={{ width: `${Math.min(100, c)}%` }} />
          </div>
          <p className="muted-inline">
            Đo mức thông tin bạn đã cung cấp, không phải chất lượng dự báo · confidence <b>{CONFIDENCE_LABEL[plan.confidence]}</b>
          </p>
        </div>
      </div>
      <div className="fields">{fieldChips(plan)}</div>
      <p className="muted-inline">✓ bạn cung cấp · ≈ giả định theo trung bình ngành · ? còn thiếu</p>
      {state.plan_changes.length > 0 && (
        <div className="changes">
          <b>Thay đổi so với v{state.plan_version - 1}</b>
          <ul>
            {state.plan_changes.map((ch) => (
              <li key={ch.field}>
                {ch.field}: {ch.before} → <b>{ch.after}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
      <InfoForm busy={busy} onSend={onSend} />
    </section>
  )
}

function BenchmarkCard({ state }: Pick<Props, 'state'>) {
  const b = state.benchmark
  if (!b) return null
  return (
    <section className="card" aria-labelledby="bm-h">
      <h3 id="bm-h">
        <span className="n">1</span>Benchmark ngành <span className="badge">dữ liệu mô phỏng</span>
      </h3>
      <div className="kpis">
        <Kpi label="Campaign tham chiếu" value={num(b.n_campaigns)} hint={b.peer_group} />
        <Kpi label="Tỷ lệ dùng (redeem/stock)" value={pct(b.redeem_rate)} />
        <Kpi label="Chi phí / lượt" value={vnd(b.cost_per_redeem_vnd)} />
        <Kpi label="GMV / chi phí" value={`${b.gmv_per_cost.toFixed(1).replace('.', ',')}×`} />
      </div>
      {!b.sample_ok && <p className="note">Mẫu nhỏ, đã nới nhóm so sánh (fallback {b.peer_fallback_level}).</p>}
    </section>
  )
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {hint && <div className="kpi-hint">{hint}</div>}
    </div>
  )
}

function Voucher({ o, label }: { o: VoucherOption; label: string }) {
  return (
    <div className={`voucher ${o.role === 'primary' ? 'primary-voucher' : ''}`}>
      <div className="voucher-role">
        {label} · {Math.round(o.budget_share * 100)}% ngân sách ({vnd(o.budget_vnd)})
      </div>
      <div className="voucher-title">{voucherTitle(o)}</div>
      <div className="muted-inline">
        {VOUCHER_TYPE_LABEL[o.voucher_type]} · đơn tối thiểu {vnd(o.min_spend)} · điểm {o.score}
      </div>
      <div className="mini">
        <div>
          Stock<b>{num(o.vc_stock)}</b>
        </div>
        <div>
          RR dự kiến<b>{pct(o.expected_rr)}</b>
        </div>
        <div>
          Lượt dự kiến<b>{num(o.expected_redeems)}</b>
        </div>
        <div>
          Chi phí<b>{vnd(o.expected_cost_vnd)}</b>
        </div>
      </div>
      <div className="muted-inline">RR: {o.rr_basis}</div>
    </div>
  )
}

function VoucherCard({ state, busy, onSend }: Pick<Props, 'state' | 'busy' | 'onSend'>) {
  const plan = state.plan!
  const alts = plan.options.filter(
    (o) => o.design_key !== plan.primary.design_key && o.design_key !== plan.secondary?.design_key,
  )
  return (
    <section className="card" aria-labelledby="vc-h">
      <h3 id="vc-h">
        <span className="n">2</span>Voucher đề xuất
      </h3>
      <div className="grid2">
        <Voucher o={plan.primary} label="Voucher chính" />
        {plan.secondary && <Voucher o={plan.secondary} label="Voucher phụ" />}
      </div>
      {alts.length > 0 && (
        <div className="table-wrap">
          <table>
            <caption>Phương án khác đã cân nhắc (cùng toàn bộ ngân sách)</caption>
            <thead>
              <tr>
                <th>Phương án</th>
                <th>Điểm</th>
                <th>RR</th>
                <th>Lượt</th>
              </tr>
            </thead>
            <tbody>
              {alts.map((o) => (
                <tr key={o.option_id}>
                  <td>
                    {o.option_id}. {voucherTitle(o)}, đơn từ {vnd(o.min_spend)}
                  </td>
                  <td>{o.score}</td>
                  <td>{pct(o.expected_rr)}</td>
                  <td>{num(o.expected_redeems)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="controls" role="group" aria-label="Ưu tiên và what-if">
        {PREFERENCES.map((p) => (
          <button
            key={p.key}
            type="button"
            className={`chip ${plan.plan_version_inputs.preference === p.key ? 'active' : 'neutral'}`}
            aria-pressed={plan.plan_version_inputs.preference === p.key}
            disabled={busy || plan.plan_version_inputs.preference === p.key}
            onClick={() => onSend(`[UI] Đổi ưu tiên sang "${p.label}" (preference=${p.key}), tính lại plan.`)}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          className="chip neutral"
          disabled={busy}
          onClick={() => onSend('[UI] What-if: giảm ngân sách 30%, tính lại plan và so với bản trước.')}
        >
          What-if: ngân sách −30%
        </button>
      </div>
    </section>
  )
}

function TargetCard({ state, busy, onSend, chosenTarget, onChooseTarget }: Omit<Props, 'onDecide' | 'deciding'>) {
  const t = state.target
  if (!t) {
    return (
      <section className="card" aria-labelledby="tg-h">
        <h3 id="tg-h">
          <span className="n">3</span>Tệp khách
        </h3>
        <p className="muted">Chưa tính tệp khách.</p>
        <button type="button" className="secondary" disabled={busy} onClick={() => onSend('[UI] Tính tệp khách cho plan hiện tại.')}>
          Tính tệp khách
        </button>
      </section>
    )
  }
  const opt = t.options[0]
  const loc = [t.location.city, ...(t.location.districts ?? [])].filter(Boolean).join(' · ')
  return (
    <section className="card" aria-labelledby="tg-h">
      <h3 id="tg-h">
        <span className="n">3</span>Tệp khách · {loc || 'cả tỉnh'}
        {t.estimate_source === 'mock' && <span className="badge">aggregate theo quận · snapshot {t.snapshot_date}</span>}
      </h3>
      {state.target_stale && (
        <p className="note" role="status">
          Plan đã đổi sau lần tính tệp này.{' '}
          <button type="button" className="link" disabled={busy} onClick={() => onSend('[UI] Tính lại tệp khách cho plan mới.')}>
            Tính lại tệp
          </button>
        </p>
      )}
      <div className="segments">
        {Object.entries(t.segments).map(([k, v]) => (
          <span key={k} className="field-chip">
            {SEGMENT_LABEL[k] ?? k}: <b>{roundPool(v)}</b>
          </span>
        ))}
      </div>
      <fieldset className="target-sets">
        <legend>Bạn chọn tệp cho voucher chính</legend>
        {TARGET_SETS.map(({ key, label, hint }) => {
          const s = opt.targeting[key]
          return (
            <label key={key} className={`target-set ${chosenTarget === key ? 'on' : ''}`}>
              <input type="radio" name="target-set" value={key} checked={chosenTarget === key} onChange={() => onChooseTarget(key)} />
              <span className="target-name">
                {label} <span className="muted-inline">· {hint}</span>
              </span>
              <span className="mini">
                <span>
                  Số người<b>{roundPool(s.pool)}</b>
                </span>
                <span>
                  Capacity<b>{roundPool(s.capacity)}</b>
                </span>
                <span>
                  Lượt dự kiến<b>{num(s.expected_redeem)}</b>
                </span>
                <span>
                  Chi phí<b>{vnd(s.expected_cost)}</b>
                </span>
              </span>
              <span className="muted-inline">{s.segments.map((x) => SEGMENT_LABEL[x] ?? x).join(' + ')}</span>
            </label>
          )
        })}
      </fieldset>
      <p className="muted-inline">Chỉ hiện số tổng hợp, làm tròn tới trăm. Không xuất danh sách user.</p>
    </section>
  )
}

function Forecast({ state }: Pick<Props, 'state'>) {
  const plan = state.plan!
  const budget = plan.plan_version_inputs.budget_vnd
  return (
    <section className="card" aria-labelledby="fc-h">
      <h3 id="fc-h">
        <span className="n">4</span>Ngân sách & dự báo
      </h3>
      <div className="kpis">
        <Kpi label="Lượt dùng voucher" value={num(plan.totals.redeems)} />
        <Kpi label="Chi phí dự kiến" value={vnd(plan.totals.cost_vnd)} hint={`/ ${vnd(budget)}`} />
        <Kpi label="GMV ước tính" value={vnd(plan.totals.gmv_vnd)} hint="số lượt × giỏ tối thiểu" />
        <Kpi label="Confidence" value={CONFIDENCE_LABEL[plan.confidence]} hint="ước tính từ benchmark" />
      </div>
      <p className="muted-inline">GMV ở đây không phải doanh thu tăng thêm.</p>
    </section>
  )
}

function ReplayCard({ state, busy, onSend }: Pick<Props, 'state' | 'busy' | 'onSend'>) {
  const r = state.replay
  return (
    <section className="card" aria-labelledby="rp-h">
      <h3 id="rp-h">
        <span className="n">5</span>Replay 7 ngày {r?.data_origin === 'mock' && <span className="badge strong">mô phỏng</span>}
      </h3>
      {!r ? (
        <>
          <p className="muted">Chạy thử 7 ngày đầu trên campaign mô phỏng cùng ngành để xem tín hiệu và chẩn đoán.</p>
          <button type="button" className="secondary" disabled={busy} onClick={() => onSend('[UI] Mô phỏng 7 ngày đầu (replay), chẩn đoán và đề xuất chỉnh.')}>
            Mô phỏng 7 ngày
          </button>
        </>
      ) : (
        <>
          <div className="kpis">
            <Kpi label={`Dự báo đến ngày ${r.through_day}`} value={num(r.forecast_vs_actual.redeems_forecast)} />
            <Kpi label="Thực tế (mô phỏng)" value={num(r.forecast_vs_actual.redeems_actual)} />
            <Kpi label="Chênh lệch" value={`${r.forecast_vs_actual.delta_pct}%`} />
            <Kpi label="Ngân sách đã dùng" value={`${r.signals.budget_used_pct}%`} />
          </div>
          <div className="days" aria-label="Lượt dùng theo ngày">
            {r.days.map((d) => {
              const max = Math.max(...r.days.map((x) => x.redeems), 1)
              return (
                <div key={d.day} className="day">
                  <i style={{ height: `${(d.redeems / max) * 100}%` }} />
                  <span>N{d.day}</span>
                  <b>{d.redeems}</b>
                </div>
              )
            })}
          </div>
          <div className="table-wrap">
            <table>
              <caption>Chuyển đổi theo segment (lũy kế)</caption>
              <thead>
                <tr>
                  <th>Segment</th>
                  <th>Gửi</th>
                  <th>Dùng</th>
                  <th>Tỷ lệ</th>
                </tr>
              </thead>
              <tbody>
                {r.signals.segments.map((s) => (
                  <tr key={s.segment}>
                    <td>{SEGMENT_LABEL[s.segment] ?? s.segment}</td>
                    <td>{s.delivery < 100 ? '<100' : num(s.delivery)}</td>
                    <td>{num(s.redeems)}</td>
                    <td>{pct(s.conv_rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted-inline">{r.forecast_vs_actual.method}</p>
          <div className="controls" role="group" aria-label="Quyết định sau replay">
            <button type="button" className="primary" disabled={busy} onClick={() => onSend('[UI] Áp dụng đề xuất chỉnh của agent sau replay: tính lại plan và tệp.')}>
              Áp dụng đề xuất
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => onSend('[UI] Giữ nguyên plan, không áp dụng đề xuất.')}>
              Giữ nguyên
            </button>
          </div>
        </>
      )}
    </section>
  )
}

function collectWarnings(state: PanelState): Warning[] {
  const all = [
    ...(state.plan?.warnings ?? []),
    ...(state.target?.warnings ?? []),
    ...(state.target?.options.flatMap((o) => o.warnings) ?? []),
    ...(state.replay?.warnings ?? []),
  ]
  const seen = new Set<string>()
  return all.filter((w) => {
    const k = `${w.code}|${w.message}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

function WarningsCard({ warnings }: { warnings: Warning[] }) {
  const shown = warnings.filter((w) => w.code !== 'CONSENT_UNVERIFIED')
  shown.sort((a, b) => Number(HIGHLIGHT.has(b.code)) - Number(HIGHLIGHT.has(a.code)))
  return (
    <section className="card" aria-labelledby="wn-h">
      <h3 id="wn-h">
        <span className="n">6</span>Cảnh báo
      </h3>
      {shown.length === 0 ? (
        <p className="muted">Không có cảnh báo.</p>
      ) : (
        <ul className="warnings">
          {shown.map((w) => (
            <li key={`${w.code}|${w.message}`} className={HIGHLIGHT.has(w.code) ? 'warning strong' : 'warning'}>
              <b>
                ⚠ <code>{w.code}</code>
              </b>{' '}
              {w.message}
              {w.impact && <div>Ảnh hưởng: {w.impact}</div>}
              {w.fix && <div>Cách sửa: {w.fix}</div>}
              {w.workaround && <div>Chạy tiếp: {w.workaround}</div>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const DRAFT_STATUS: Record<string, string> = {
  pending_approval: 'Chờ duyệt',
  approved: 'Đã duyệt',
  rejected: 'Đã từ chối',
}

function DraftCard({ state, busy, onSend, chosenTarget, onDecide, deciding }: Props) {
  const d = state.draft
  return (
    <section className="card" aria-labelledby="df-h">
      <h3 id="df-h">
        <span className="n">7</span>Bản nháp campaign
        {d && <span className={`status-pill ${d.status}`}>{DRAFT_STATUS[d.status]}</span>}
      </h3>
      {!d ? (
        <>
          <p className="muted">
            Khi bạn chốt plan, agent soạn bản nháp (lưu DB sandbox, không gọi API voucher thật). Chỉ bạn duyệt được.
          </p>
          <button
            type="button"
            className="primary"
            disabled={busy || !state.target}
            onClick={() => onSend(`[UI] Chốt plan hiện tại với tệp "${chosenTarget}", tạo bản nháp campaign.`)}
          >
            Chốt plan & tạo bản nháp
          </button>
          {!state.target && <p className="muted-inline">Cần tính tệp khách trước.</p>}
        </>
      ) : (
        <>
          <p className="muted-inline">
            {d.draft_id} · tạo bởi agent lúc {new Date(d.created_at).toLocaleString('vi-VN')}
            {d.decided_at && ` · ${d.decided_by === 'human' ? 'người' : d.decided_by} quyết lúc ${new Date(d.decided_at).toLocaleString('vi-VN')}`}
          </p>
          <div className="md brief">
            <Markdown remarkPlugins={[remarkGfm]}>{d.brief_markdown}</Markdown>
          </div>
          {d.status === 'pending_approval' && (
            <div className="controls" role="group" aria-label="Duyệt bản nháp">
              <button type="button" className="primary" disabled={deciding} onClick={() => onDecide('approve')}>
                Duyệt
              </button>
              <button type="button" className="secondary" disabled={deciding} onClick={() => onDecide('reject')}>
                Từ chối
              </button>
              <span className="muted-inline">Agent không thể bấm nút này.</span>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function PlanPanel(props: Props) {
  const { state } = props
  const warnings = collectWarnings(state)
  const consent = warnings.some((w) => w.code === 'CONSENT_UNVERIFIED')
  return (
    <section className="plan" aria-label="Plan panel">
      <Roles />
      <IndustryConfirm state={state} busy={props.busy} onSend={props.onSend} />
      {!state.plan ? (
        <Empty />
      ) : (
        <>
          <PlanHeader state={state} busy={props.busy} onSend={props.onSend} />
          <BenchmarkCard state={state} />
          <VoucherCard state={state} busy={props.busy} onSend={props.onSend} />
          <TargetCard {...props} />
          <Forecast state={state} />
          <ReplayCard state={state} busy={props.busy} onSend={props.onSend} />
          <WarningsCard warnings={warnings} />
          <DraftCard {...props} />
        </>
      )}
      {consent && (
        <p className="footnote">
          * Pool đang lọc is_consent nhưng chưa xác nhận nghĩa của cột với owner view USER_PROFILE (CONSENT_UNVERIFIED).
        </p>
      )}
    </section>
  )
}

export default PlanPanel
