// Step ② "Đối tượng khách hàng": the agent's suggestion and the two quick choices described along the
// 6 audience dimensions of ui_copy.yaml, plus the owner's own pick (suggest_target custom_*).
import { useState } from 'react'
import { ageLabel, num } from './format'
import { demandOf, describeAudience, fill, industryNoun, meter, poolPlain, type MeterLevel } from './copy'
import type { Catalog, CustomDims, PanelState, Relation, TargetSetName, UiConfig } from './types'
import { targetRow, ui } from './workflow'

type Props = {
  state: PanelState
  cfg: UiConfig
  catalog: Catalog | null
  busy: boolean
  chosen: TargetSetName
  onChoose: (t: TargetSetName) => void
  ages: string[]
  gender: string
  onSend: (text: string) => void
}

const RELATIONS: Relation[] = ['active', 'lapsed', 'dormant', 'never']

export function Meter({ level, ratio, cfg }: { level: MeterLevel; ratio: number; cfg: UiConfig }) {
  const m = cfg.copy.audience_meter
  // 0..6× capacity/demand on a 3-zone track: too few · enough (1–4×) · too broad.
  const pos = Math.min(100, (Math.min(ratio, 6) / 6) * 100)
  return (
    <div className={`meter ${level}`}>
      <div
        className="meter-track"
        role="meter"
        aria-label="Độ vừa của đối tượng"
        aria-valuemin={0}
        aria-valuemax={6}
        aria-valuenow={Math.round(ratio * 10) / 10}
        aria-valuetext={m[level].label}
      >
        <span className="zone small" />
        <span className="zone ok" />
        <span className="zone broad" />
        <i style={{ left: `${pos}%` }} />
      </div>
      <div className="meter-labels" aria-hidden="true">
        <span>Quá ít</span>
        <span>Vừa</span>
        <span>Quá rộng</span>
      </div>
      <p className="meter-text">
        {level === 'ok' ? '✓' : '!'} {m[level].label}
      </p>
    </div>
  )
}

function SetCard({ k, props }: { k: TargetSetName; props: Props }) {
  const { state, cfg, chosen, onChoose, ages, gender } = props
  const row = targetRow(state, 'P', k)
  if (!row) return null
  const c = cfg.copy
  const ts = c.target_sets[k]
  const noun = industryNoun(state.plan?.plan_version_inputs.industry, c)
  const m = meter(row, demandOf(state))
  const lines = describeAudience(state, k, c, { ages, gender })
  const on = chosen === k
  return (
    <article className={`aud-card ${on ? 'on' : ''} ${k}`} aria-labelledby={`aud-${k}`}>
      <header>
        <h4 id={`aud-${k}`}>{ts.title}</h4>
        {k === 'recommended' && <span className="tag ag">Trợ lý gợi ý</span>}
      </header>
      {ts.desc && <p className="muted-inline">{fill(ts.desc, { industry_noun: noun })}</p>}
      <p className="aud-pool" title={c.summary_card.pool_tooltip}>
        {poolPlain(row.pool, c)}
      </p>
      {(k === 'recommended' || k === 'custom') && (
        <dl className="dims">
          {lines.map((l) => (
            <div key={l.key}>
              <dt>{l.label}</dt>
              <dd className={l.key === 'spending' ? 'muted-inline' : ''}>{l.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="muted-inline">
        {fill(c.glossary.capacity, { n: num(row.capacity) })} · {fill(c.glossary.expected_redeems, { n: num(row.expected_redeem) })}
      </p>
      <Meter level={m.level} ratio={m.ratio} cfg={cfg} />
      <button type="button" className={on ? 'primary' : 'secondary'} aria-pressed={on} onClick={() => onChoose(k)}>
        {on ? '✓ Đang dùng' : (ts.button ?? `Chọn: ${ts.title}`)}
      </button>
    </article>
  )
}

function CustomPicker(props: Props) {
  const { state, cfg, catalog, busy, onSend } = props
  const c = cfg.copy
  const dims = Object.fromEntries(c.audience_dimensions.map((d) => [d.key, d]))
  const prev = state.target?.custom_dims
  const objective = catalog?.objectives.find((o) => o.code === state.plan?.plan_version_inputs.objective)
  const excluded = new Set(objective?.exclude_buckets ?? [])
  const segs = state.target?.segments ?? {}
  const hasCustomers = ['active', 'lapsed', 'dormant'].some((s) => (segs[s] ?? 0) > 0)
  const loc = state.target?.location
  const [relations, setRelations] = useState<Relation[]>(prev?.relations ?? (hasCustomers ? RELATIONS.filter((r) => !excluded.has(r)) : ['never']))
  const [habit, setHabit] = useState<CustomDims['habit']>(prev?.habit ?? 'all')
  const [nearOnly, setNearOnly] = useState(prev?.near_only ?? false)
  const [city, setCity] = useState(loc?.city ?? '')
  const [districts, setDistricts] = useState<string[]>(loc?.districts ?? [])
  const [ages, setAges] = useState<string[]>(props.ages)
  const [gender, setGender] = useState(props.gender)
  const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x])
  const noun = industryNoun(state.plan?.plan_version_inputs.industry, c)
  const available = (r: Relation) => r === 'never' || hasCustomers
  const empty = relations.filter(available).length === 0
  const location = city ? `${city}${districts.length ? `|${districts.join(';')}` : ''}` : ''

  function submit() {
    const rel = relations.filter(available)
    onSend(ui.customTarget({ relations: rel, habit, near_only: nearOnly }, location, ages, gender))
  }

  return (
    <fieldset className="custom-picker" disabled={busy}>
      <legend>{c.target_sets.custom.title}: chọn theo 6 tiêu chí</legend>

      <div className="dim">
        <span className="dim-label">{dims.location?.label}</span>
        <div className="dim-body">
          <label>
            <span className="visually-hidden">Tỉnh/thành</span>
            <select
              value={city}
              onChange={(e) => {
                setCity(e.target.value)
                setDistricts([])
              }}
            >
              <option value="">Theo khu vực của quán</option>
              {Object.keys(catalog?.districts ?? {}).map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </select>
          </label>
          {city && (
            <div className="checks" role="group" aria-label="Quận">
              {(catalog?.districts[city] ?? []).map((d) => (
                <label key={d} className="check">
                  <input type="checkbox" checked={districts.includes(d)} onChange={() => setDistricts((xs) => toggle(xs, d))} /> {d}
                </label>
              ))}
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={nearOnly} onChange={(e) => setNearOnly(e.target.checked)} /> Chỉ người đang ở gần quán (theo vị trí điện thoại)
          </label>
        </div>
      </div>

      <div className="dim">
        <span className="dim-label">{dims.demographic?.label}</span>
        <div className="dim-body checks" role="group" aria-label="Độ tuổi">
          {(catalog?.age_groups ?? []).map((a) => (
            <label key={a} className="check">
              <input type="checkbox" checked={ages.includes(a)} onChange={() => setAges((xs) => toggle(xs, a))} /> {ageLabel(a)}
            </label>
          ))}
          <label>
            <span className="visually-hidden">Giới tính</span>
            <select value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="">Mọi giới tính</option>
              <option value="male">Nam</option>
              <option value="female">Nữ</option>
            </select>
          </label>
        </div>
      </div>

      <div className="dim">
        <span className="dim-label">{dims.relation?.label}</span>
        <div className="dim-body">
          <div className="checks" role="group" aria-label={dims.relation?.label}>
            {RELATIONS.map((r) => (
              <label key={r} className={`check ${available(r) ? '' : 'disabled'}`}>
                <input
                  type="checkbox"
                  disabled={!available(r)}
                  checked={available(r) && relations.includes(r)}
                  onChange={() => setRelations((xs) => toggle(xs, r))}
                />{' '}
                {dims.relation?.options?.[r] ?? r}
                {excluded.has(r) && available(r) && <span className="hint"> · thường không gửi cho mục tiêu này</span>}
              </label>
            ))}
          </div>
          {!hasCustomers && <p className="muted-inline">{dims.relation?.no_data_note}</p>}
        </div>
      </div>

      <div className="dim">
        <span className="dim-label">{dims.habit?.label}</span>
        <div className="dim-body checks" role="radiogroup" aria-label={dims.habit?.label}>
          {(['all', 'same'] as const).map((h) => (
            <label key={h} className="check">
              <input type="radio" name="habit" checked={habit === h} disabled={!relations.includes('never')} onChange={() => setHabit(h)} />{' '}
              {fill(dims.habit?.options?.[h] ?? h, { industry_noun: noun })}
            </label>
          ))}
          <span className="muted-inline">{dims.habit?.note}</span>
        </div>
      </div>

      <div className="dim">
        <span className="dim-label">{dims.exclude?.label}</span>
        <div className="dim-body">
          <label className={`check ${hasCustomers ? '' : 'disabled'}`}>
            <input
              type="checkbox"
              disabled={!hasCustomers}
              checked={!relations.includes('active')}
              onChange={(e) => setRelations((xs) => (e.target.checked ? xs.filter((x) => x !== 'active') : [...xs, 'active']))}
            />{' '}
            {dims.exclude?.options?.exclude_active}
          </label>
        </div>
      </div>

      <div className="dim">
        <span className="dim-label">{dims.spending?.label}</span>
        <div className="dim-body">
          <label className="check disabled">
            <input type="checkbox" disabled /> Chưa có dữ liệu
          </label>
        </div>
      </div>

      <div className="row-actions">
        <button type="button" className="secondary" disabled={busy || empty} onClick={submit}>
          Tính đối tượng này
        </button>
        {empty && <span className="error">Chọn ít nhất một nhóm khách.</span>}
      </div>
    </fieldset>
  )
}

export default function Audience(props: Props) {
  const { state, cfg, busy, onSend } = props
  const [picking, setPicking] = useState(false)
  if (!state.target) {
    return (
      <div className="empty-step">
        <p className="muted">Trợ lý chưa tính đối tượng cho ưu đãi này.</p>
        <button type="button" className="secondary" disabled={busy} onClick={() => onSend(ui.computeTarget())}>
          Tính đối tượng khách hàng
        </button>
      </div>
    )
  }
  const hasCustom = targetRow(state, 'P', 'custom') != null
  return (
    <>
      {state.target_stale && (
        <p className="note" role="status">
          Ưu đãi vừa đổi nên số người có thể đã khác.{' '}
          <button type="button" className="link" disabled={busy} onClick={() => onSend(ui.computeTarget())}>
            Tính lại
          </button>
        </p>
      )}
      <SetCard k="recommended" props={props} />
      <div className="aud-quick">
        <SetCard k="narrow" props={props} />
        <SetCard k="broad" props={props} />
      </div>
      {hasCustom && <SetCard k="custom" props={props} />}
      {cfg.flow.allow_custom_audience &&
        (picking ? (
          <CustomPicker key={JSON.stringify(state.target.custom_dims ?? null)} {...props} />
        ) : (
          <p className="custom-toggle">
            <button type="button" className="link" onClick={() => setPicking(true)}>
              {hasCustom ? 'Sửa đối tượng tự chọn' : `${cfg.copy.target_sets.custom.title}: chọn theo 6 tiêu chí`}
            </button>
          </p>
        ))}
    </>
  )
}
