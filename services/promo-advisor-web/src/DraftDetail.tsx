// A draft opened from the Chương trình list: the plan in plain words, the human-only Duyệt / Từ chối,
// and an action to start a new plan from this draft.
import { useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { UnauthorizedError, decideDraft, getDraft } from './api'
import { fill, plainWarnings, poolPlain, voucherPlain } from './copy'
import { OBJECTIVE_LABEL, kfmt, num } from './format'
import type { Draft, DraftFull, UiConfig } from './types'

type Props = {
  draftId: string
  cfg: UiConfig
  onBack: () => void
  // a new conversation that starts from this plan
  onEdit: (draftId: string, about: string) => void
  // after Duyệt the draft is a running campaign: the caller opens its dashboard
  onDecided: (draft: Draft & { conversation_id: string }, decision: 'approve' | 'reject') => void
  onSessionExpired: () => void
}

const STATUS: Record<string, string> = { pending_approval: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Đã từ chối' }

export default function DraftDetail({ draftId, cfg, onBack, onEdit, onDecided, onSessionExpired }: Props) {
  const c = cfg.copy
  const [d, setD] = useState<DraftFull | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deciding, setDeciding] = useState(false)

  useEffect(() => {
    let cancelled = false
    getDraft(draftId)
      .then((x) => !cancelled && setD(x))
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else setError('Không tải được bản nháp.')
      })
    return () => {
      cancelled = true
    }
  }, [draftId, onSessionExpired])

  async function decide(decision: 'approve' | 'reject') {
    if (!d) return
    setDeciding(true)
    setError(null)
    try {
      const updated = await decideDraft(d.draft_id, decision)
      setD({ ...d, ...updated })
      onDecided({ ...updated, conversation_id: d.conversation_id }, decision)
    } catch (err) {
      if (err instanceof UnauthorizedError) onSessionExpired()
      else setError('Không cập nhật được bản nháp. Có thể nó vừa được duyệt ở nơi khác; tải lại để xem.')
    } finally {
      setDeciding(false)
    }
  }

  const back = (
    <button type="button" className="link back" onClick={onBack}>
      ← Tất cả chương trình
    </button>
  )
  if (!d) return error ? <div>{back}<p className="error">{error}</p></div> : <p className="muted">Đang tải bản nháp…</p>

  const p = d.payload
  const pv = p.plan_inputs
  const notes = plainWarnings(p.warnings ?? [], null, c)
  const redeems = p.target?.expected_redeem
  return (
    <div className="campaign">
      {back}
      <section className="card" aria-labelledby="draft-h">
        <div className="camp-head">
          <div className="campaign-heading">
            <span className="campaign-code">{d.draft_id}</span>
            <div className="campaign-meta">
              <span className={`status-pill ${d.status}`}>{STATUS[d.status] ?? d.status}</span>
            </div>
            <h2 id="draft-h">{voucherPlain(p.option, c)}</h2>
          </div>
        </div>
        <dl className="review">
          <div>
            <dt>Mục tiêu</dt>
            <dd>
              {OBJECTIVE_LABEL[pv.objective] ?? pv.objective} · ngân sách {kfmt(pv.budget_vnd)} · {pv.days ?? '—'} ngày
            </dd>
          </div>
          <div>
            <dt>Ưu đãi chính</dt>
            <dd>
              {voucherPlain(p.option, c)} · {num(p.option.vc_stock)} voucher
            </dd>
          </div>
          {p.secondary && (
            <div>
              <dt>Ưu đãi phụ</dt>
              <dd>
                {voucherPlain(p.secondary, c)} · {num(p.secondary.vc_stock)} voucher
              </dd>
            </div>
          )}
          <div>
            <dt>Đối tượng</dt>
            <dd>
              {c.target_sets[p.target_set]?.title ?? p.target_set} · {poolPlain(p.target.pool, c)}
            </dd>
          </div>
          <div>
            <dt>Dự kiến</dt>
            <dd>
              {redeems != null ? fill(c.glossary.expected_redeems, { n: num(redeems) }) : '—'}
              {p.target?.expected_cost != null ? ` · ${fill(c.glossary.expected_cost, { n: kfmt(p.target.expected_cost) })}` : ''}
            </dd>
          </div>
        </dl>
        {notes.length > 0 && (
          <>
            <h3>Cần lưu ý</h3>
            <ul className="plain-notes">
              {notes.map((w) => (
                <li key={w.code}>
                  <span>{w.text}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        <details className="draft-brief">
          <summary>Xem bản kế hoạch đầy đủ</summary>
          <div className="md brief">
            <Markdown remarkPlugins={[remarkGfm]}>{d.brief_markdown}</Markdown>
          </div>
        </details>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {d.status === 'pending_approval' ? (
          <div className="row-actions" role="group" aria-label="Duyệt kế hoạch">
            <button type="button" className="primary" disabled={deciding} onClick={() => void decide('approve')}>
              Duyệt
            </button>
            <button type="button" className="secondary" disabled={deciding} onClick={() => void decide('reject')}>
              Từ chối
            </button>
            <span className="topbar-spacer" />
            <button type="button" className="link" onClick={() => onEdit(d.draft_id, `chờ duyệt, ${voucherPlain(p.option, c)}`)}>
              Chỉnh kế hoạch (phiên mới)
            </button>
          </div>
        ) : (
          <div className="row-actions">
            <span className="muted-inline">
              {STATUS[d.status]}
              {d.decided_at ? ` lúc ${new Date(d.decided_at).toLocaleString('vi-VN')}` : ''}.
            </span>
            <span className="topbar-spacer" />
            <button type="button" className="link" onClick={() => onEdit(d.draft_id, `${STATUS[d.status]?.toLowerCase()}, ${voucherPlain(p.option, c)}`)}>
              Chỉnh kế hoạch (phiên mới)
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
