import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { getDataCsv, getDataTable } from './api'
import { num } from './format'
import type { DataInfo, DataTable } from './types'

type Props = { info: DataInfo; onClose: () => void }

// Preferred order, as in the team's data dictionary; other tables follow alphabetically.
const ORDER = [
  'dim_merchant',
  'merchant_monthly_agg',
  'merchant_customer_recency',
  'campaign_history',
  'campaign_perf',
  'merchant_location',
  'user_profile_district_agg',
  'replay_campaigns',
  'replay_daily',
]
const rank = (n: string) => (ORDER.includes(n) ? ORDER.indexOf(n) : ORDER.length)

function DataViewer({ info, onClose }: Props) {
  const tables = [...info.tables].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
  const [name, setName] = useState(tables[0]?.name ?? '')
  const [q, setQ] = useState('')
  const [table, setTable] = useState<DataTable | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const firstRef = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    firstRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!name) return
    const controller = new AbortController()
    // Short debounce so typing in the filter does not fire one request per key.
    const timer = window.setTimeout(() => {
      getDataTable(name, q, controller.signal)
        .then((t) => {
          setTable(t)
          setStatus(null)
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted) setStatus(`Không tải được bảng: ${String(err)}`)
        })
    }, 200)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [name, q])

  async function copyCsv() {
    try {
      const text = await getDataCsv(name)
      await navigator.clipboard.writeText(text)
      setStatus(`Đã sao chép ${name}.csv`)
    } catch {
      setStatus('Không sao chép được.')
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="data-h"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="modal-head">
          <b id="data-h">Data thô</b>
          <label className="visually-hidden" htmlFor="data-table">
            Bảng
          </label>
          <select id="data-table" ref={firstRef} value={name} onChange={(e) => setName(e.target.value)}>
            {tables.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name} ({num(t.rows)})
              </option>
            ))}
          </select>
          <label className="visually-hidden" htmlFor="data-q">
            Lọc dòng
          </label>
          <input id="data-q" placeholder="Lọc (vd M00397)" value={q} onChange={(e) => setQ(e.target.value)} maxLength={100} />
          <span className="muted-inline" role="status">
            {status ??
              (table && table.name === name
                ? `${num(table.matched)} / ${num(table.total)} dòng · hiện ${num(table.rows.length)} dòng đầu`
                : 'Đang tải…')}
          </span>
          <span className="topbar-spacer" />
          <button type="button" className="secondary small" onClick={() => void copyCsv()}>
            Sao chép CSV
          </button>
          <button type="button" className="primary small" onClick={onClose}>
            Đóng
          </button>
        </div>
        <p className="muted-inline">
          CSV của team (gói skill promo-advisor, <code>mock_data/output</code>), đúng bộ file các tool đang đọc. Merchant,
          campaign và replay là dữ liệu mô phỏng; <code>user_profile_district_agg</code> là aggregate thật theo quận
          (snapshot 25/11).
        </p>
        <div className="modal-body">
          {table && table.name === name && (
            <table className="data-table">
              <thead>
                <tr>
                  {table.columns.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <td key={j}>{v}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}

export default DataViewer
