// "Chương trình" list: every campaign started from an approved draft, across conversations,
// filtered by status (đang chạy / tạm dừng / đã kết thúc). Opening one shows its dashboard.
import { useEffect, useState } from 'react'
import { UnauthorizedError, listCampaigns } from './api'
import { voucherPlain } from './copy'
import { OBJECTIVE_LABEL, kfmt } from './format'
import type { CampaignSummary, ListStatus, UiConfig } from './types'

type Props = {
  cfg: UiConfig
  currentId: string | null
  // a campaign opens its dashboard; a draft opens its conversation at the review step
  onOpen: (row: CampaignSummary) => void
  onSessionExpired: () => void
}

type Filter = 'all' | ListStatus
const FILTERS: Filter[] = ['all', 'pending_approval', 'running', 'paused', 'ended']

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('vi-VN') : '—')

export default function CampaignList({ cfg, currentId, onOpen, onSessionExpired }: Props) {
  const c = cfg.copy
  const [rows, setRows] = useState<CampaignSummary[] | null>(null)
  const [error, setError] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    listCampaigns(controller.signal)
      // A rejected draft is not shown: it never ran and waits for nothing.
      .then((xs) => { setRows(xs.filter((r) => r.status !== 'rejected')); setError(false) })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else setError(true)
      })
    return () => controller.abort()
  }, [onSessionExpired, reload])

  const count = (f: Filter) => (rows ?? []).filter((r) => f === 'all' || r.status === f).length
  const search = query.trim().toLocaleLowerCase('vi-VN')
  const shown = (rows ?? []).filter(r => (filter === 'all' || r.status === filter)
    && [r.draft_id, r.merchant_name, r.title, r.primary ? voucherPlain(r.primary, c) : '']
      .some(value => value?.toLocaleLowerCase('vi-VN').includes(search)))
  const label = (f: Filter) => (f === 'all' ? 'Tất cả' : (c.campaign_status[f] ?? f))

  return (
    <div className="campaign-list">
      <section className="campaign-directory" aria-labelledby="clist-h">
        <header className="campaign-page-head">
          <div><h2 id="clist-h">Chương trình</h2><p className="muted-inline">Theo dõi kế hoạch, bản nháp và các chương trình đã chạy.</p></div>
          <div className="campaign-search"><label htmlFor="campaign-search">Tìm chương trình</label>
            <input id="campaign-search" type="search" placeholder="Mã chương trình, cửa hàng, ưu đãi…" value={query} onChange={e => setQuery(e.target.value)} />
          </div>
        </header>
        <div className="filter-tabs" role="tablist" aria-label="Lọc theo trạng thái">
          {FILTERS.map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} aria-controls="campaign-results" id={`filter-${f}`}
              tabIndex={filter === f ? 0 : -1} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}
              onKeyDown={event => {
                const index = FILTERS.indexOf(f)
                const next = event.key === 'ArrowRight' ? (index + 1) % FILTERS.length : event.key === 'ArrowLeft' ? (index + FILTERS.length - 1) % FILTERS.length : event.key === 'Home' ? 0 : event.key === 'End' ? FILTERS.length - 1 : null
                if (next === null) return
                event.preventDefault()
                setFilter(FILTERS[next])
                event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
              }}>
              {label(f)} <span className="count">{rows ? count(f) : ''}</span>
            </button>
          ))}
        </div>
        <div id="campaign-results" role="tabpanel" aria-labelledby={`filter-${filter}`}>
        {error ? (
          <div className="campaign-list-empty"><p className="error" role="alert">Không tải được danh sách chương trình.</p>
            <button type="button" className="secondary" onClick={() => { setError(false); setReload(n => n + 1) }}>Thử lại</button></div>
        ) : rows === null ? (
          <p className="muted">Đang tải…</p>
        ) : shown.length === 0 ? (
          <div className="empty-step">
            <p className="muted">
              {search ? `Không tìm thấy chương trình phù hợp với “${query.trim()}”.` : rows.length === 0
                ? 'Chưa có chương trình. Bắt đầu từ mục Chat để lên kế hoạch và gửi duyệt.'
                : `Không có mục nào ${label(filter).toLowerCase()}.`}
            </p>
            {search && <button type="button" className="secondary" onClick={() => setQuery('')}>Xoá tìm kiếm</button>}
          </div>
        ) : (
          <ul className="camp-rows" aria-label="Danh sách chương trình">
            {shown.map((r) => (
              <li key={r.draft_id}>
                <button
                  type="button"
                  className={`camp-row ${r.kind} ${r.conversation_id === currentId ? 'current' : ''}`}
                  disabled={!r.available && r.kind === 'campaign'}
                  onClick={() => onOpen(r)}
                >
                  <span className="camp-row-main">
                    <span className="campaign-code">{r.draft_id}</span>
                    <b>{r.primary ? voucherPlain(r.primary, c) : (r.merchant_name ?? r.title)}</b>
                    <span className="muted-inline">
                      {r.merchant_name ?? r.title}
                    </span>
                    {r.objective && <span className="camp-objective">{OBJECTIVE_LABEL[r.objective] ?? r.objective}</span>}
                  </span>
                  <span className="camp-row-meta">
                    <span className="camp-meta-label">Ngân sách</span>
                    <strong>{r.budget_vnd != null ? kfmt(r.budget_vnd) : '—'}</strong>
                    <span>{r.days ?? '—'} ngày</span>
                  </span>
                  <span className="camp-row-state">
                    <span className={`status-pill ${r.status}`}>{label(r.status)}</span>
                    {r.kind === 'campaign' ? <span>Bắt đầu {date(r.started_at)}</span> : <span>Bản nháp tạo {date(r.created_at)}</span>}
                    {!r.available && r.kind === 'campaign' && <span>Phiên đã xoá</span>}
                    {r.applied_count > 0 && <span>{r.applied_count} lần chỉnh</span>}
                  </span>
                  <span className="camp-row-go" aria-hidden="true">
                    ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        </div>
      </section>
    </div>
  )
}
