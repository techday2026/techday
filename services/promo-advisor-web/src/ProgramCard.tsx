// "Chương trình gốc": in a conversation opened to edit a program, the program as it stands now (its
// draft, and its campaign once approved) and what it needs: approve / reject, or a look at the dashboard.
import { useEffect, useState } from 'react'
import { UnauthorizedError, decideDraft, getCampaign, getDraft } from './api'
import { voucherPlain } from './copy'
import { num } from './format'
import type { CampaignView, DraftFull, UiConfig } from './types'

type Props = {
  draftId: string
  cfg: UiConfig
  onOpenCampaign: (conversationId: string, draftId: string) => void
  onSessionExpired: () => void
}

const DRAFT_STATUS: Record<string, string> = { pending_approval: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Đã từ chối' }

export default function ProgramCard({ draftId, cfg, onOpenCampaign, onSessionExpired }: Props) {
  const c = cfg.copy
  const [d, setD] = useState<DraftFull | null>(null)
  const [camp, setCamp] = useState<CampaignView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [n, setN] = useState(0) // reload after a decision

  useEffect(() => {
    let cancelled = false
    getDraft(draftId)
      .then(async (x) => {
        const v = x.status === 'approved' ? await getCampaign(x.conversation_id, 7, x.draft_id) : null
        if (!cancelled) {
          setD(x)
          setCamp(v)
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else setError('Không tải được chương trình gốc.')
      })
    return () => {
      cancelled = true
    }
  }, [draftId, n, onSessionExpired])

  async function decide(decision: 'approve' | 'reject') {
    setBusy(true)
    try {
      await decideDraft(draftId, decision)
      setN((x) => x + 1)
    } catch (err) {
      if (err instanceof UnauthorizedError) onSessionExpired()
      else setError('Không cập nhật được. Có thể chương trình vừa được duyệt ở nơi khác.')
    } finally {
      setBusy(false)
    }
  }

  const status = camp ? c.campaign_status[camp.campaign.status] : d ? DRAFT_STATUS[d.status] : null
  const statusClass = camp ? camp.campaign.status : d?.status
  const todo = camp ? camp.monitor.suggestions.filter((s) => s.actions.length > 0).length : 0
  return (
    <section className="card program-card" aria-labelledby="program-h">
      <div className="program-head">
        <span className="program-kicker">Chương trình gốc</span>
        <h3 id="program-h">
          <code>{draftId}</code>
        </h3>
        {status && <span className={`status-pill ${statusClass}`}>{status}</span>}
      </div>
      {error && <p className="error">{error}</p>}
      {!d ? (
        !error && <p className="muted-inline">Đang tải…</p>
      ) : (
        <>
          <p className="program-offer">
            {voucherPlain(d.payload.option, c)} · {num(d.payload.option.vc_stock)} voucher
          </p>
          {d.status === 'pending_approval' && (
            <div className="row-actions" role="group" aria-label="Duyệt chương trình gốc">
              <span className="program-need">Cần duyệt:</span>
              <button type="button" className="primary small" disabled={busy} onClick={() => void decide('approve')}>
                Duyệt
              </button>
              <button type="button" className="secondary small" disabled={busy} onClick={() => void decide('reject')}>
                Từ chối
              </button>
            </div>
          )}
          {camp && (
            <div className="row-actions">
              <span className="program-need">
                {camp.campaign.status === 'ended'
                  ? `Đã chạy ${camp.duration_days} ngày.`
                  : `Ngày ${camp.day}/${camp.duration_days}: ${num(camp.replay.forecast_vs_actual.redeems_actual)} / ${num(camp.replay.forecast_vs_actual.redeems_forecast)} lượt dùng.`}
                {todo > 0 && camp.campaign.status === 'running' ? ` ${todo} đề xuất cần xem.` : ''}
              </span>
              <button type="button" className="secondary small" onClick={() => onOpenCampaign(d.conversation_id, d.draft_id)}>
                Xem chương trình
              </button>
            </div>
          )}
          {d.status === 'rejected' && <p className="muted-inline">Kế hoạch này đã bị từ chối; chỉnh ở đây rồi gửi duyệt lại.</p>}
          <p className="muted-inline">Chỉnh trong chat rồi gửi duyệt sẽ tạo chương trình mới; chương trình gốc giữ nguyên.</p>
        </>
      )}
    </section>
  )
}
