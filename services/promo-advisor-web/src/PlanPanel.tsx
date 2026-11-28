import { useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  CONFIDENCE_LABEL,
  FIELD_LABEL,
  OBJECTIVE_LABEL,
  SCORE_PART_LABEL,
  SEGMENT_LABEL,
  SET_LABEL,
  SOURCE_LABEL,
  VOUCHER_TYPE_LABEL,
  ageLabel,
  dec,
  kfmt,
  num,
  pct,
  roundPool,
  ticketText,
  voucherText,
} from './format'
import InputForm from './InputForm'
import type { Catalog, DataInfo, Field, PanelState, Replay, TargetSetName, VoucherOption, Warning } from './types'
import { targetRow, ui, type Change, type Decided } from './workflow'

type Props = {
  state: PanelState
  catalog: Catalog | null
  dataInfo: DataInfo | null
  onOpenData: () => void
  busy: boolean
  decided: Decided
  changes: Change[] | null
  chosenTarget: TargetSetName
  onChooseTarget: (t: TargetSetName) => void
  ages: string[]
  gender: string
  onFilter: (ages: string[], gender: string) => void
  formOpen: boolean
  onToggleForm: () => void
  onSubmitForm: (input: Record<string, unknown>, location: string) => void
  onSend: (text: string) => void
  onConfirmIndustry: (label: string, code: string) => void
  onDecide: (decision: 'approve' | 'reject') => void
  deciding: boolean
}

const HIGHLIGHT = new Set(['MOCK_SOURCE', 'REPLAY_MOCK'])
const SETS: TargetSetName[] = ['narrow', 'recommended', 'broad']

function industryLabel(code: string | undefined, props: Pick<Props, 'catalog' | 'state'>): string {
  if (!code) return '—'
  if (code === 'overall') return 'Tổng mọi ngành'
  return (
    props.catalog?.industries.find((i) => i.code === code)?.label ??
    props.state.industry_resolution?.candidates.find((c) => c.industry === code)?.label ??
    code
  )
}

const asField = (f: unknown): Field | null => (f && typeof f === 'object' && 'source' in (f as Field) ? (f as Field) : null)

function fieldText(k: string, f: Field): string {
  const v = f.value
  if (v == null || Array.isArray(v)) return ''
  if (k === 'aov') return `: ${kfmt(v as number)}`
  if (/pct|rate/.test(k)) return `: ${pct(v as number, 0)}`
  if (typeof v === 'number') return `: ${num(v)}`
  return `: ${String(v)}`
}

function Roles() {
  return (
    <div className="roles">
      <div>
        <span className="tag ag">Agent làm</span>
        <b>Tính và đề xuất</b>
        <p>Hiểu câu chat · tra benchmark · thiết kế & chấm điểm voucher · tính tệp khách · đọc replay & chẩn đoán · soạn draft</p>
      </div>
      <div>
        <span className="tag hu">Người quyết</span>
        <b>Chọn và chốt</b>
        <p>
          Xác nhận ngành · bổ sung/sửa thông tin · chọn ưu tiên · chọn tệp · áp dụng hay bỏ đề xuất chỉnh · chốt plan ·{' '}
          <b>duyệt draft</b>
        </p>
      </div>
    </div>
  )
}

function IndustryConfirm({ state, busy, onConfirmIndustry }: Pick<Props, 'state' | 'busy' | 'onConfirmIndustry'>) {
  const r = state.industry_resolution
  if (!r || r.status !== 'suggested') return null
  if (asField(state.plan?.profile.merchant.industry)?.source === 'declared') return null
  return (
    <section className="card attention" aria-labelledby="industry-h">
      <h3 id="industry-h">
        Xác nhận ngành <span className="tag hu">Bạn quyết</span>
      </h3>
      <p className="muted">Ngành bạn nói chưa có trong benchmark. Gợi ý của tool:</p>
      <div className="quick">
        {r.candidates.map((c, i) => (
          <button key={c.industry} type="button" className="chip" disabled={busy} onClick={() => onConfirmIndustry(c.label, c.industry)}>
            {c.label}
            {i === 0 ? ' (gợi ý)' : ''}
          </button>
        ))}
        <button type="button" className="chip neutral" disabled={busy} onClick={() => onConfirmIndustry('Tổng mọi ngành', 'overall')}>
          Không ngành nào hợp → benchmark tổng
        </button>
      </div>
    </section>
  )
}

function Header(props: Props) {
  const { state, changes, onToggleForm } = props
  const plan = state.plan!
  const pv = plan.plan_version_inputs
  const pf = plan.profile
  const c = plan.input_completeness_pct
  const tone = c >= 75 ? 'good' : c >= 50 ? 'mid' : 'low'
  const name = asField(pf.merchant.merchant_name)?.value as string | null
  const loc = state.target?.location
  const fields: [string, Field][] = []
  for (const k of ['merchant_name', 'industry', 'scale', 'region', 'branch_count']) {
    const f = asField(pf.merchant[k])
    if (f) fields.push([k, f])
  }
  for (const k of ['aov', 'margin_pct', 'repeat_rate_30d', 'peak_hours', 'offpeak_hours', 'monthly_txn', 'monthly_users']) {
    const f = asField(pf.business[k])
    if (f) fields.push([k, f])
  }
  for (const [k, f] of Object.entries(pf.customers ?? {})) fields.push([k, f])

  return (
    <section className="card" aria-labelledby="plan-h">
      <div className="plan-head">
        <div className="plan-title">
          <h2 id="plan-h">
            Plan v{state.plan_version} · {OBJECTIVE_LABEL[pv.objective] ?? pv.objective}
          </h2>
          <p className="muted-inline">
            {name ?? 'Merchant'} · {industryLabel(pv.industry, props)} ({plan.industry_resolution?.status ?? state.industry_resolution?.status}
            {asField(pf.merchant.industry)?.source === 'declared' ? ', đã xác nhận' : ''}) · {pv.scale} · ngân sách {kfmt(pv.budget_vnd)} ·{' '}
            {pv.days ?? '—'} ngày
            {loc?.city ? ` · ${loc.city}${loc.districts?.length ? ` – ${loc.districts.join(', ')}` : ''}` : ''} · ưu tiên {pv.preference}
            {pv.min_spend_factor != null && pv.min_spend_factor !== 1 ? ` · min_spend_factor ${dec(pv.min_spend_factor, 2)}` : ''} ·{' '}
            {pf.mode === 'internal' ? 'merchant nội bộ (data)' : 'merchant tự khai'}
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
            Không phải độ chính xác dự báo · Confidence dự báo:{' '}
            <span className={`clab ${plan.confidence}`}>{CONFIDENCE_LABEL[plan.confidence]}</span>
            {plan.confidence_score != null && ` (${plan.confidence_score})`}
          </p>
        </div>
      </div>
      <ul className="fields" aria-label="Thông tin merchant theo nguồn">
        {fields.map(([k, f]) => {
          const mark = f.source === 'declared' || f.source === 'data' ? '✓' : f.source === 'industry_default' ? '≈' : '○'
          const value = k === 'industry' && typeof f.value === 'string' ? `: ${industryLabel(f.value, props)}` : fieldText(k, f)
          return (
            <li key={k} className={`fd ${f.source}`} title={SOURCE_LABEL[f.source]}>
              {mark} {FIELD_LABEL[k] ?? k}
              {value}
            </li>
          )
        })}
      </ul>
      <p className="muted-inline">
        ✓ người dùng khai / từ data · ≈ trung bình ngành · ○ chưa có —{' '}
        <button type="button" className="link" onClick={onToggleForm}>
          sửa thông tin
        </button>
      </p>
      {changes && (
        <div className="changes">
          <b>Thay đổi so với bản trước</b>
          <ul>
            {changes.length === 0 ? (
              <li>Không đổi số so với bản trước</li>
            ) : (
              changes.map((ch) => (
                <li key={ch.label}>
                  {ch.label}: {ch.before} → <b>{ch.after}</b>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </section>
  )
}

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'ok' | 'bad' }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className={`kpi-value ${tone ?? ''}`}>{value}</div>
      {hint && <div className="kpi-hint">{hint}</div>}
    </div>
  )
}

function SectionTitle({ n, title, tool, human }: { n: number; title: string; tool?: string; human?: string }) {
  return (
    <h3 id={`s${n}-h`}>
      <span className="n">{n}</span>
      {title}
      {tool && <span className="tool">{tool}</span>}
      {human && <span className="tag hu">{human}</span>}
    </h3>
  )
}

function BenchmarkCard({ state }: Pick<Props, 'state'>) {
  const b = state.benchmark ?? state.plan?.benchmark
  if (!b) return null
  return (
    <section className="card" aria-labelledby="s1-h">
      <SectionTitle n={1} title="Benchmark ngành" tool="get_industry_benchmark" />
      <div className="kpis">
        <Kpi
          label="Campaign so sánh"
          value={num(b.n_campaigns)}
          hint={`${b.sample_ok ? 'đủ mẫu' : 'thiếu mẫu'}${b.peer_fallback_level ? ` · fallback cấp ${b.peer_fallback_level}` : ''}`}
        />
        <Kpi label="RR (redeem/stock)" value={pct(b.redeem_rate)} />
        <Kpi label="Chi phí / lượt" value={kfmt(b.cost_per_redeem_vnd)} />
        <Kpi label="GMV / chi phí" value={`${dec(b.gmv_per_cost, 2)}×`} hint={`AOV nhóm so sánh ${kfmt(b.aov_vnd)}`} />
      </div>
      <p className="muted-inline sub">
        Nhóm so sánh: {b.peer_group}
        {b.by_voucher_type?.map((x) => ` · ${VOUCHER_TYPE_LABEL[x.voucher_type] ?? x.voucher_type} ${pct(x.redeem_rate)} (n=${x.n})`)}
        {b.excluded ? ` · ${b.excluded}` : ''}
      </p>
    </section>
  )
}

const scoreTone = (s: number) => (s >= 80 ? 'good' : s >= 65 ? 'mid' : 'low')

function Voucher({ o, label, confidence }: { o: VoucherOption; label: string; confidence: string }) {
  const primary = o.role === 'primary'
  return (
    <div className={`voucher ${primary ? 'primary-voucher' : ''}`}>
      <div className="voucher-role">
        {label} · {Math.round(o.budget_share * 100)}% ngân sách ({kfmt(o.budget_vnd)})
      </div>
      <div className="vt">
        <div className={`ticket ${primary ? '' : 'sec'}`} aria-hidden="true">
          {ticketText(o)}
          <small>{o.voucher_type === 'fixed_amount' ? 'FIXED' : '% CAP'}</small>
        </div>
        <div className="vt-body">
          <b>{VOUCHER_TYPE_LABEL[o.voucher_type]}</b>
          {o.voucher_scope === 'product' && <span className="pill">theo sản phẩm</span>}
          <div className="muted-inline">
            {voucherText(o)}
            {o.usage_limit_per_user != null && ` · tối đa ${o.usage_limit_per_user} lần/người`}
            {o.duration_days != null && ` · ${o.duration_days} ngày`}
          </div>
        </div>
        <div className={`ring ${scoreTone(o.score)}`} aria-label={`Điểm ${Math.round(o.score)}`}>
          {Math.round(o.score)}
          <small>điểm</small>
        </div>
      </div>
      <div className="mini six">
        <div>
          Stock<b>{num(o.vc_stock)}</b>
        </div>
        <div>
          RR dự kiến<b>{pct(o.expected_rr)}</b>
        </div>
        <div>
          Lượt dùng<b>{num(o.expected_redeems)}</b>
        </div>
        <div>
          Chi phí dự kiến<b>{kfmt(o.expected_cost_vnd)}</b>
        </div>
        <div>
          Giảm thực tế<b>{pct(o.effective_discount_pct)}</b>
        </div>
        <div>
          GMV / chi phí<b>{o.gmv_per_cost != null ? `${dec(o.gmv_per_cost, 2)}×` : '—'}</b>
        </div>
      </div>
      <div className="muted-inline">
        RR: {o.rr_basis} · confidence <span className={`clab ${confidence}`}>{CONFIDENCE_LABEL[confidence]}</span>
      </div>
      {o.score_parts && (
        <div className="bars int">
          {Object.entries(o.score_parts).map(([k, v]) => (
            <div key={k} className="score-row">
              <span>{SCORE_PART_LABEL[k] ?? k}</span>
              <div className="bar">
                <i style={{ width: `${v * 100}%` }} />
              </div>
              <b>{v.toFixed(2)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function VoucherCard({ state }: Pick<Props, 'state'>) {
  const plan = state.plan!
  return (
    <section className="card" aria-labelledby="s2-h">
      <SectionTitle n={2} title="Voucher đề xuất" tool="design_plan" />
      <div className="grid2">
        <Voucher o={plan.primary} label="Voucher chính" confidence={plan.confidence} />
        {plan.secondary && <Voucher o={plan.secondary} label="Voucher phụ" confidence={plan.confidence} />}
      </div>
      {plan.options.length > 0 && (
        <div className="table-wrap">
          <table>
            <caption>Phương án khác (100% ngân sách)</caption>
            <thead>
              <tr>
                <th>Voucher</th>
                <th className="num">Điểm</th>
                <th className="num">RR</th>
                <th className="num">Lượt dùng</th>
              </tr>
            </thead>
            <tbody>
              {plan.options.map((o) => (
                <tr key={o.option_id}>
                  <td>{voucherText(o)}</td>
                  <td className="num">{o.score}</td>
                  <td className="num">{pct(o.expected_rr)}</td>
                  <td className="num">{num(o.expected_redeems)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {plan.weights_used && (
        <p className="muted-inline int">
          Trọng số:{' '}
          {Object.entries(plan.weights_used)
            .map(([k, v]) => `${SCORE_PART_LABEL[k] ?? k} ${Math.round(v * 100)}%`)
            .join(' · ')}
        </p>
      )}
    </section>
  )
}

function TargetCard(props: Props) {
  const { state, busy, chosenTarget, onChooseTarget, catalog, onSend } = props
  const t = state.target
  const [ages, setAges] = useState<string[]>(props.ages)
  const [gender, setGender] = useState(props.gender)
  const toggleAge = (a: string) => setAges((xs) => (xs.includes(a) ? xs.filter((x) => x !== a) : [...xs, a]))

  return (
    <section className="card" aria-labelledby="s3-h">
      <SectionTitle n={3} title="Tệp khách" tool="suggest_target" human="Bạn chọn" />
      {!t ? (
        <>
          <p className="muted">Chưa tính tệp.</p>
          <button type="button" className="secondary" disabled={busy} onClick={() => onSend(ui.computeTarget())}>
            Tính tệp khách
          </button>
        </>
      ) : (
        <>
          <p className="muted-inline">
            Khu vực: {t.location.city ?? '—'}
            {t.location.districts?.length ? ` – ${t.location.districts.join(', ')}` : ' (cả tỉnh)'}
            {t.location.source && ` · nguồn vị trí: ${t.location.source}`}
            {t.estimate_source === 'mock' && ` · aggregate theo quận, snapshot ${t.snapshot_date}`}
          </p>
          {state.target_stale && (
            <p className="note" role="status">
              Plan đã đổi sau lần tính tệp này.{' '}
              <button type="button" className="link" disabled={busy} onClick={() => onSend(ui.computeTarget())}>
                Tính lại tệp
              </button>
            </p>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Segment</th>
                  <th className="num">Số người</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(t.segments).map(([k, v]) => (
                  <tr key={k}>
                    <td>{SEGMENT_LABEL[k] ?? k}</td>
                    <td className="num">{v === 0 ? '0' : roundPool(v)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ctl" role="group" aria-label="Lọc tệp khách">
            <span className="tag hu">Bạn lọc</span>
            {(catalog?.age_groups ?? []).map((a) => (
              <label key={a} className="check">
                <input type="checkbox" checked={ages.includes(a)} onChange={() => toggleAge(a)} /> {ageLabel(a)}
              </label>
            ))}
            <label className="visually-hidden" htmlFor="gender-select">
              Giới tính
            </label>
            <select id="gender-select" value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="">Mọi giới</option>
              <option value="male">Nam</option>
              <option value="female">Nữ</option>
            </select>
            <button type="button" className="secondary small" disabled={busy} onClick={() => props.onFilter(ages, gender)}>
              Tính lại tệp
            </button>
          </div>
          <div className="sets" role="group" aria-label="Chọn tệp cho voucher chính">
            {SETS.map((k) => {
              const r = targetRow(state, 'P', k)
              if (!r) return null
              return (
                <button key={k} type="button" className={`set ${chosenTarget === k ? 'on' : ''}`} aria-pressed={chosenTarget === k} onClick={() => onChooseTarget(k)}>
                  <span className="set-name">
                    <b>{SET_LABEL[k]}</b>
                    {k === 'recommended' && <span className="tag ag">Agent gợi ý</span>}
                  </span>
                  <span className="big">{roundPool(r.pool)}</span>
                  <span className="sm">người · {r.segments.map((s) => SEGMENT_LABEL[s] ?? s).join(' + ')}</span>
                  <span className="sm">
                    Hấp thụ ~{num(r.capacity)} lượt · dự kiến {num(r.expected_redeem)} lượt · {kfmt(r.expected_cost)} · độ phủ {r.reach_score}
                  </span>
                </button>
              )
            })}
          </div>
          <p className="muted-inline">Số cho voucher chính; làm tròn tới trăm, segment &lt;100 hiện "&lt;100". Không xuất danh sách user.</p>
          {t.assumptions.length > 0 && (
            <ul className="assumptions">
              {t.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

function Forecast({ state, chosenTarget }: Pick<Props, 'state' | 'chosenTarget'>) {
  const plan = state.plan!
  const rP = targetRow(state, 'P', chosenTarget)
  const rS = targetRow(state, 'S', chosenTarget)
  return (
    <section className="card" aria-labelledby="s4-h">
      <SectionTitle n={4} title="Dự báo tổng" />
      <div className="kpis">
        <Kpi label="Lượt dùng (design_plan)" value={num(plan.totals.redeems)} />
        <Kpi label="Chi phí dự kiến" value={kfmt(plan.totals.cost_vnd)} hint={`/ ${kfmt(plan.plan_version_inputs.budget_vnd)}`} />
        <Kpi label="GMV ước tính" value={kfmt(plan.totals.gmv_vnd)} hint="lượt × giỏ tối thiểu" />
        <Kpi
          label={`Sau khi áp tệp ${SET_LABEL[chosenTarget]}`}
          value={rP ? num(rP.expected_redeem + (rS?.expected_redeem ?? 0)) : '—'}
          hint={rP ? `lượt · ${kfmt(rP.expected_cost + (rS?.expected_cost ?? 0))}` : 'chưa có tệp'}
        />
      </div>
      {plan.totals.note && <p className="muted-inline sub">{plan.totals.note}</p>}
    </section>
  )
}

function ReplayChart({ r }: { r: Replay }) {
  const W = 360
  const H = 100
  const fc = (r.plan?.forecast_redeems_total ?? 0) / Math.max(1, r.duration_days)
  const max = Math.max(...r.days.map((d) => d.redeems), fc, 1) * 1.15
  const bw = W / Math.max(r.duration_days, r.days.length)
  const y = (v: number) => H - (v / max) * H
  return (
    <svg className="replay-chart" viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label="Lượt dùng theo ngày so với dự báo">
      {r.days.map((d, i) => (
        <rect key={d.day} x={i * bw + 2} y={y(d.redeems)} width={bw - 4} height={H - y(d.redeems)} rx={2} className="bar-fill">
          <title>
            Ngày {d.day}: {d.redeems} lượt
          </title>
        </rect>
      ))}
      {fc > 0 && (
        <>
          <line x1={0} x2={W} y1={y(fc)} y2={y(fc)} className="forecast-line" />
          <text x={W - 2} y={y(fc) - 4} fontSize={9} textAnchor="end" className="forecast-text">
            dự báo ~{Math.round(fc)}/ngày
          </text>
        </>
      )}
      {r.days.map((d, i) => (
        <text key={d.day} x={i * bw + bw / 2} y={H + 12} fontSize={8.5} textAnchor="middle" className="axis-text">
          {d.day}
        </text>
      ))}
    </svg>
  )
}

function ReplayCard({ state }: Pick<Props, 'state'>) {
  const r = state.replay
  if (!r) return null
  const f = r.forecast_vs_actual
  return (
    <section className="card" aria-labelledby="s5-h">
      <SectionTitle n={5} title={`Replay ${r.through_day} ngày`} tool="fetch_campaign_performance" />
      <div className="kpis three">
        <Kpi
          label="Thực tế vs dự báo"
          value={`${f.delta_pct > 0 ? '+' : ''}${dec(f.delta_pct)}%`}
          hint={`${num(f.redeems_actual)} / ${num(f.redeems_forecast)} lượt`}
          tone={f.delta_pct < 0 ? 'bad' : 'ok'}
        />
        <Kpi label="Ngân sách đã dùng" value={`${dec(r.signals.budget_used_pct)}%`} />
        <Kpi label="Min spend / AOV" value={`${dec(r.signals.min_spend_over_aov, 2)}×`} />
      </div>
      <ReplayChart r={r} />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Segment</th>
              <th className="num">Phát</th>
              <th className="num">Dùng</th>
              <th className="num">Chuyển đổi</th>
            </tr>
          </thead>
          <tbody>
            {r.signals.segments.map((s) => (
              <tr key={s.segment}>
                <td>{SEGMENT_LABEL[s.segment] ?? s.segment}</td>
                <td className="num">{s.delivery < 100 ? '<100' : num(s.delivery)}</td>
                <td className="num">{num(s.redeems)}</td>
                <td className="num">{pct(s.conv_rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted-inline sub">
        {f.method} · campaign {r.campaign_id} ({r.data_origin === 'mock' ? 'mô phỏng' : r.data_origin})
      </p>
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

function WarningBox({ w }: { w: Warning }) {
  return (
    <li className={`warning ${HIGHLIGHT.has(w.code) ? 'strong' : ''}`}>
      {w.plain ? (
        <div>
          {w.plain}
          <details className="wdetail">
            <summary>Chi tiết kỹ thuật</summary>
            <code>{w.code}</code> {w.message}
          </details>
        </div>
      ) : (
        // conversations saved before the API added `plain`
        <div>
          <code>{w.code}</code> {w.message}
        </div>
      )}
      {(w.impact || w.fix || w.workaround) && (
        <dl className="wgrid">
          {w.impact && (
            <>
              <dt>Ảnh hưởng</dt>
              <dd>{w.impact}</dd>
            </>
          )}
          {w.fix && (
            <>
              <dt>Cách sửa</dt>
              <dd>{w.fix}</dd>
            </>
          )}
          {w.workaround && (
            <>
              <dt>Chạy tiếp</dt>
              <dd>{w.workaround}</dd>
            </>
          )}
        </dl>
      )}
    </li>
  )
}

function WarningsCard({ warnings, n }: { warnings: Warning[]; n: number }) {
  const shown = warnings.filter((w) => w.code !== 'CONSENT_UNVERIFIED')
  shown.sort((a, b) => Number(HIGHLIGHT.has(b.code)) - Number(HIGHLIGHT.has(a.code)))
  return (
    <section className="card" aria-labelledby={`s${n}-h`}>
      <SectionTitle n={n} title="Cảnh báo từ tool" />
      {shown.length === 0 ? (
        <p className="note ok">Không có cảnh báo</p>
      ) : (
        <ul className="warnings">
          {shown.map((w) => (
            <WarningBox key={`${w.code}|${w.message}`} w={w} />
          ))}
        </ul>
      )}
    </section>
  )
}

function WhoDecides({ state, decided }: Pick<Props, 'state' | 'decided'>) {
  const done = [
    'Hiểu yêu cầu',
    ...(state.benchmark || state.plan ? ['Tra benchmark ngành'] : []),
    ...(state.plan ? ['Thiết kế & chấm điểm voucher'] : []),
    ...(state.target ? ['Tính tệp khách'] : []),
    ...(state.replay ? ['Đọc replay & chẩn đoán'] : []),
    ...(state.draft ? ['Soạn draft'] : []),
  ]
  const human: [keyof Decided, string][] = [
    ['industry', 'Xác nhận ngành'],
    ['info', 'Bổ sung / sửa thông tin'],
    ['pref', 'Chọn ưu tiên / what-if'],
    ['tset', 'Chọn tệp khách'],
    ['replay', 'Xem replay, áp dụng hay bỏ đề xuất'],
    ['approve', 'Duyệt draft'],
  ]
  return (
    <section className="card" aria-labelledby="who-h">
      <h3 id="who-h">Ai quyết gì</h3>
      <div className="grid2">
        <div>
          <span className="tag ag">Agent đã làm</span>
          <ul className="ctrl">
            {done.map((x) => (
              <li key={x}>
                <span className="d" aria-hidden="true">
                  ✓
                </span>{' '}
                {x}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <span className="tag hu">Bạn quyết</span>
          <ul className="ctrl">
            {human.map(([k, label]) => (
              <li key={k}>
                <span className={decided[k] ? 'd' : 'p'} aria-hidden="true">
                  {decided[k] ? '✓' : '○'}
                </span>{' '}
                {label}
                <span className="visually-hidden">{decided[k] ? ' (đã làm)' : ' (chưa)'}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

const DRAFT_STATUS: Record<string, string> = {
  pending_approval: 'Chờ duyệt',
  approved: 'Đã duyệt (sandbox)',
  rejected: 'Đã từ chối',
}

function DraftCard({ state, onDecide, deciding }: Pick<Props, 'state' | 'onDecide' | 'deciding'>) {
  const d = state.draft
  const [copied, setCopied] = useState(false)
  if (!d) return null
  function copy() {
    void navigator.clipboard?.writeText(d!.brief_markdown).then(
      () => setCopied(true),
      () => setCopied(false),
    )
  }
  return (
    <section className="card" aria-labelledby="df-h">
      <h3 id="df-h">
        Bản nháp campaign <span className="tool">create_campaign_draft</span> <span className="tag hu">Bạn duyệt</span>
        <span className={`status-pill ${d.status}`}>{DRAFT_STATUS[d.status]}</span>
      </h3>
      <p className="muted-inline">
        {d.draft_id} · tạo bởi agent lúc {new Date(d.created_at).toLocaleString('vi-VN')}
        {d.decided_at && ` · ${d.decided_by === 'human' ? 'người' : d.decided_by} quyết lúc ${new Date(d.decided_at).toLocaleString('vi-VN')}`}
      </p>
      <div className="md brief">
        <Markdown remarkPlugins={[remarkGfm]}>{d.brief_markdown}</Markdown>
      </div>
      <div className="qr" role="group" aria-label="Duyệt bản nháp">
        {d.status === 'pending_approval' && (
          <>
            <span className="qr-label">Bạn quyết</span>
            <button type="button" className="primary" disabled={deciding} onClick={() => onDecide('approve')}>
              Duyệt
            </button>
            <button type="button" className="secondary" disabled={deciding} onClick={() => onDecide('reject')}>
              Từ chối
            </button>
          </>
        )}
        <button type="button" className="secondary" onClick={copy}>
          {copied ? 'Đã sao chép' : 'Sao chép brief'}
        </button>
      </div>
      <p className="muted-inline">Lưu trong DB sandbox của app. Không gọi API voucher production. Agent không bấm được nút Duyệt.</p>
    </section>
  )
}

// Same files the tools read on the server: the team's CSVs from the skill package.
function dataLine(info: DataInfo | null): string {
  if (!info) return 'Data: CSV của team'
  const rows = (n: string) => num(info.tables.find((t) => t.name === n)?.rows ?? 0)
  return `Data: CSV của team (mô phỏng) · ${rows('dim_merchant')} merchant · ${rows('campaign_history')} campaign · tool chạy trên server`
}

function PlanPanel(props: Props) {
  const { state, catalog, formOpen } = props
  const warnings = collectWarnings(state)
  const consent = warnings.find((w) => w.code === 'CONSENT_UNVERIFIED')
  const t = state.target
  return (
    <section className="plan" aria-label="Plan panel">
      <div className="plan-top">
        <button type="button" className={`secondary small ${formOpen ? 'on' : ''}`} aria-expanded={formOpen} onClick={props.onToggleForm}>
          Thông tin đầu vào
        </button>
        <button type="button" className="secondary small" onClick={props.onOpenData} disabled={!props.dataInfo}>
          Xem data thô
        </button>
        <span className="muted-inline">{dataLine(props.dataInfo)}</span>
      </div>
      {formOpen && (
        <InputForm
          key={state.plan_version}
          catalog={catalog}
          state={state}
          busy={props.busy}
          onSubmit={props.onSubmitForm}
          onClose={props.onToggleForm}
        />
      )}
      <IndustryConfirm state={state} busy={props.busy} onConfirmIndustry={props.onConfirmIndustry} />
      {!state.plan ? (
        <>
          <div className="empty">
            <b>Plan khuyến mãi sẽ hiện ở đây</b>
            <p className="muted">
              Mô tả merchant ở khung chat, hoặc bấm <b>Thông tin đầu vào</b> để điền form.
            </p>
            <Roles />
          </div>
          <DraftCard state={state} onDecide={props.onDecide} deciding={props.deciding} />
        </>
      ) : (
        <>
          <p className="banner-mock">
            <b>DỮ LIỆU MÔ PHỎNG.</b> Merchant, campaign và replay là mock ({state.plan.source}); pool từ aggregate theo quận
            {t?.snapshot_date ? `, snapshot ${t.snapshot_date}` : ''}. Mọi số là ước tính từ benchmark, kèm mức confidence.
          </p>
          <Header {...props} />
          <BenchmarkCard state={state} />
          <VoucherCard state={state} />
          <TargetCard key={`${props.ages.join()}|${props.gender}`} {...props} />
          <Forecast state={state} chosenTarget={props.chosenTarget} />
          <ReplayCard state={state} />
          <WarningsCard warnings={warnings} n={state.replay ? 6 : 5} />
          <WhoDecides state={state} decided={props.decided} />
          <DraftCard state={state} onDecide={props.onDecide} deciding={props.deciding} />
        </>
      )}
      {consent && (
        <p className="footnote">
          * {consent.message}
          {consent.impact ? ` (${consent.impact})` : ''}. {consent.fix ?? 'Xác nhận với owner view USER_PROFILE.'}
        </p>
      )}
    </section>
  )
}

export default PlanPanel
