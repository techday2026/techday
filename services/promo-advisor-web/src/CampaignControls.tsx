import { useState } from 'react'
import UsageChart from './UsageChart'
import { kfmt, num } from './format'
import type { CampaignUpdate, CampaignView } from './types'

export function HourlyStats({ view }: { view: CampaignView }) {
  const hours = Array.from({ length: 24 }, (_, h) => view.replay.days.reduce((n, d) => n + (d.hour_histogram?.[h] ?? 0), 0))
  if (!view.replay.days.some(d => d.hour_histogram)) return null
  return (
    <section className="card" aria-labelledby="hourly-h">
      <h3 id="hourly-h">Theo giờ trong ngày</h3>
      <UsageChart values={hours.map((value, h) => ({ label: String(h), value }))} xLabel="Giờ trong ngày"
        label={`Lượt dùng theo giờ, đông nhất: ${view.replay.signals.top_hours.join(', ')} giờ`} />
      <details><summary>Xem số lượt theo giờ</summary><div className="table-wrap"><table>
        <thead><tr><th>Giờ</th><th>Lượt dùng</th></tr></thead>
        <tbody>{hours.map((value, h) => <tr key={h}><th>{h}h</th><td>{num(value)}</td></tr>)}</tbody>
      </table></div></details>
    </section>
  )
}

type Props = { view: CampaignView; busy: boolean; internal: boolean; onUpdate: (update: CampaignUpdate) => Promise<void> }

export default function CampaignControls({ view, busy, internal, onUpdate }: Props) {
  const settings = view.settings
  const week = Math.ceil(view.day / 7)
  const saved = settings?.weekly_revenue[String(week)]
  const fieldKey = `${view.campaign.draft_id}:${week}:${saved}`
  const [edit, setEdit] = useState({ key: fieldKey, value: saved === undefined ? '' : String(saved / 1_000_000) })
  const revenue = edit.key === fieldKey ? edit.value : saved === undefined ? '' : String(saved / 1_000_000)
  const [scenarioEdit, setScenarioEdit] = useState({ key: '', value: '' })
  const scenarioKey = `${view.campaign.draft_id}:${settings?.scenario}`
  const scenario = scenarioEdit.key === scenarioKey ? scenarioEdit.value : settings?.scenario ?? 'slow'
  if (!settings) return null
  const gmv = view.replay.days.filter(d => Math.ceil(d.day / 7) === week).reduce((s, d) => s + (d.gmv_vnd ?? 0), 0)
  const segments = view.replay.signals.segments
  const newUses = segments.filter(s => s.segment.startsWith('never')).reduce((n, s) => n + s.redeems, 0)
  const oldUses = segments.filter(s => !s.segment.startsWith('never')).reduce((n, s) => n + s.redeems, 0)
  return <section className="card campaign-controls" aria-label="Dữ liệu chương trình">
    <div className="campaign-setting">
      <div className="campaign-setting-heading">
        <h3>Giao dịch MoMo</h3>
        <p>Phân biệt lượt dùng voucher của khách mới và khách cũ.</p>
      </div>
      <div className="campaign-setting-content">
        <label className="campaign-consent">
          <input type="checkbox" checked={settings.share_transactions} disabled={busy || settings.internal_merchant}
            onChange={e => void onUpdate({ share_transactions: e.target.checked })} />
          <span>Quán đồng ý cho dùng giao dịch MoMo</span>
        </label>
        {settings.internal_merchant && <p className="campaign-field-note">Đã có dữ liệu giao dịch của quán.</p>}
        {settings.share_transactions && <dl className="campaign-data-metrics">
          <div><dt>Lượt dùng của khách mới</dt><dd>{num(newUses)}</dd></div>
          <div><dt>Lượt dùng của khách cũ</dt><dd>{num(oldUses)}</dd></div>
        </dl>}
        {settings.share_transactions && <p className="campaign-field-note">Số lượt dùng là dữ liệu mô phỏng.</p>}
      </div>
    </div>
    <form className="campaign-setting" onSubmit={e => { e.preventDefault(); if (revenue !== '') void onUpdate({ week, revenue_vnd: Number(revenue) * 1_000_000 }) }}>
      <div className="campaign-setting-heading">
        <h3>Doanh thu tuần {week}</h3>
        <p>Ngày {(week - 1) * 7 + 1}–{Math.min(week * 7, view.duration_days)} của chương trình.</p>
      </div>
      <div className="campaign-setting-content">
        <label className="campaign-field-label" htmlFor="weekly-revenue">Tổng doanh thu</label>
        <div className="campaign-revenue-entry">
          <div className="campaign-amount-field">
            <input id="weekly-revenue" type="number" min="0" max="10000000" step="0.001" required
              aria-describedby="weekly-revenue-unit weekly-revenue-help" placeholder="0"
              value={revenue} disabled={busy} onChange={e => setEdit({ key: fieldKey, value: e.target.value })} />
            <span id="weekly-revenue-unit">triệu đồng</span>
          </div>
          <button className="secondary" disabled={busy || revenue === ''} type="submit">Lưu doanh thu</button>
        </div>
        <p id="weekly-revenue-help" className="campaign-field-note">Tổng thu từ mọi hình thức thanh toán, gồm cả tiền mặt.</p>
        {saved !== undefined && <p className="campaign-saved-revenue" role="status">Đã lưu: <strong>{kfmt(saved)}</strong></p>}
        <dl className="campaign-data-metrics">
          <div><dt>Đơn có voucher · đến ngày {view.day}</dt><dd>{kfmt(gmv)}</dd></div>
          {saved !== undefined && <div><dt>Tỷ trọng trên doanh thu</dt><dd>{saved > 0 ? `${(gmv / saved * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%` : '—'}</dd></div>}
        </dl>
      </div>
    </form>
    {internal && view.campaign.status !== 'ended' && <div className="campaign-setting">
      <div className="campaign-setting-heading">
        <h3>Mô phỏng</h3>
        <p>Chọn tình huống để theo dõi chương trình.</p>
      </div>
      <div className="campaign-setting-content">
        <label className="campaign-field-label" htmlFor="scenario">Kịch bản mô phỏng</label>
        <div className="campaign-scenario-entry">
          <select id="scenario" value={scenario} disabled={busy} onChange={e => setScenarioEdit({ key: scenarioKey, value: e.target.value })}>
            {settings.scenarios.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}
          </select>
          <button type="button" className="secondary" disabled={busy} onClick={() => void onUpdate({ scenario })}>Đổi kịch bản và chạy lại</button>
        </div>
        <p className="campaign-field-note">Chạy lại từ ngày 1 và xoá các điều chỉnh mô phỏng của chương trình này.</p>
      </div>
    </div>}
  </section>
}
