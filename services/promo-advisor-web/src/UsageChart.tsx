import { num } from './format'

type Props = {
  values: { label: string; value: number }[]
  xLabel: 'Ngày' | 'Giờ trong ngày'
  label: string
  forecast?: number
  changes?: number[]
}

export default function UsageChart({ values, xLabel, label, forecast = 0, changes = [] }: Props) {
  const left = 64, top = 28, width = 520, height = 140
  const roughStep = Math.max(1, Math.max(forecast, ...values.map(v => v.value), 1) / 4)
  const magnitude = 10 ** Math.floor(Math.log10(roughStep))
  const step = ([1, 2, 5, 10].find(n => n * magnitude >= roughStep) ?? 10) * magnitude
  const max = step * 4
  const y = (value: number) => top + height - value / max * height
  const barWidth = width / Math.max(1, values.length)
  const labelEvery = Math.max(1, Math.ceil(values.length / 30))
  return <svg className="usage-chart" viewBox="0 0 600 214" role="img" aria-label={label}>
    <text x={left} y="15" fontSize="12" fill="currentColor">Lượt dùng voucher</text>
    {Array.from({ length: 5 }, (_, i) => i * step).map(tick => <g key={tick}>
      <line x1={left} x2={left + width} y1={y(tick)} y2={y(tick)} stroke="currentColor" opacity="0.12" />
      <text x={left - 9} y={y(tick) + 4} textAnchor="end" fontSize="11" fill="currentColor">{num(tick)}</text>
    </g>)}
    <line x1={left} x2={left} y1={top} y2={top + height} stroke="currentColor" opacity="0.35" />
    <line x1={left} x2={left + width} y1={top + height} y2={top + height} stroke="currentColor" opacity="0.35" />
    {values.map((v, i) => <g key={v.label}>
      <rect x={left + i * barWidth + 1} y={y(v.value)} width={Math.max(1, barWidth - 2)} height={Math.max(0, top + height - y(v.value))}
        rx="2" className="bar-fill" fill="var(--primary, #0075de)">
        <title>{xLabel === 'Ngày' ? `Ngày ${v.label}` : `${v.label} giờ`}: {num(v.value)} lượt dùng voucher</title>
      </rect>
      {(i % labelEvery === 0 || i === values.length - 1) && <text x={left + (i + 0.5) * barWidth} y={top + height + 15} textAnchor="middle" fontSize="10" fill="currentColor">{v.label}</text>}
    </g>)}
    {forecast > 0 && <line x1={left} x2={left + width} y1={y(forecast)} y2={y(forecast)} className="plan-line" stroke="currentColor" strokeDasharray="5 4">
      <title>Kế hoạch: {num(Math.round(forecast))} lượt dùng mỗi ngày</title>
    </line>}
    {changes.map(day => <line key={day} x1={left + day * barWidth} x2={left + day * barWidth} y1={top} y2={top + height} className="change-line">
      <title>Đã chỉnh ngày {day}</title>
    </line>)}
    <text x={left + width / 2} y="207" textAnchor="middle" fontSize="12" fill="currentColor">{xLabel}</text>
  </svg>
}
