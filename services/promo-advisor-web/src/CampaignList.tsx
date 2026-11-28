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

  useEffect(() => {
    const controller = new AbortController()
    listCampaigns(controller.signal)
      // A rejected draft is not shown: it never ran and waits for nothing.
      .then((xs) => setRows(xs.filter((r) => r.status !== 'rejected')))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else setError(true)
      })
    return () => controller.abort()
  }, [onSessionExpired])

  const count = (f: Filter) => (rows ?? []).filter((r) => f === 'all' || r.status === f).length
  const shown = (rows ?? []).filter((r) => filter === 'all' || r.status === filter)
  const label = (f: Filter) => (f === 'all' ? 'Tất cả' : (c.campaign_status[f] ?? f))

  return (
    <div className="campaign-list">
      <section className="card" aria-labelledby="clist-h">
        <h2 id="clist-h">Chương trình</h2>
        <div className="filter-tabs" role="tablist" aria-label="Lọc theo trạng thái">
          {FILTERS.map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {label(f)} <span className="count">{rows ? count(f) : ''}</span>
            </button>
          ))}
        </div>
        {error ? (
          <p className="error" role="alert">
            Không tải được danh sách chương trình.
          </p>
        ) : rows === null ? (
          <p className="muted">Đang tải…</p>
        ) : shown.length === 0 ? (
          <div className="empty-step">
            <p className="muted">
              {rows.length === 0
                ? 'Chưa có chương trình nào. Lên kế hoạch ở mục Chat rồi gửi duyệt; người duyệt bấm Duyệt thì chương trình bắt đầu chạy.'
                : `Không có mục nào ${label(filter).toLowerCase()}.`}
            </p>
          </div>
        ) : (
          <ul className="camp-rows" aria-label="Danh sách chương trình">
            {shown.map((r) => (
              <li key={r.draft_id}>
                <button
                  type="button"
                  className={`camp-row ${r.kind} ${r.conversation_id === currentId && r.is_current ? 'current' : ''}`}
                  disabled={!r.available && r.kind === 'campaign'}
                  onClick={() => onOpen(r)}
                >
                  <span className="camp-row-main">
                    <b>{r.merchant_name ?? r.title}</b>
                    <span className="muted-inline">{r.primary ? voucherPlain(r.primary, c) : r.title}</span>
                  </span>
                  <span className="camp-row-meta">
                    {r.objective && <span>{OBJECTIVE_LABEL[r.objective] ?? r.objective}</span>}
                    <span>
                      {r.budget_vnd != null ? kfmt(r.budget_vnd) : '—'} · {r.days ?? '—'} ngày
                    </span>
                    {r.kind === 'campaign' ? <span>Bắt đầu {date(r.started_at)}</span> : <span>Bản nháp tạo {date(r.created_at)}</span>}
                    {!r.available && r.kind === 'campaign' && <span>Phiên đã xoá</span>}
                    {r.applied_count > 0 && <span>{r.applied_count} lần chỉnh</span>}
                  </span>
                  <span className={`status-pill ${r.status}`}>{label(r.status)}</span>
                  <span className="camp-row-go" aria-hidden="true">
                    ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
