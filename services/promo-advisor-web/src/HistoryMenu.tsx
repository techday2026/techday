import { useEffect, useRef, useState } from 'react'
import { UnauthorizedError, deleteConversation, listConversations } from './api'
import type { ConversationSummary } from './types'

type Props = {
  currentId: string | null
  disabled: boolean
  onOpen: (id: string) => void
  onDeleted: (id: string) => void
  onSessionExpired: () => void
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

// "Lịch sử": past conversations saved on the server, newest first.
function HistoryMenu({ currentId, disabled, onOpen, onDeleted, onSessionExpired }: Props) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<ConversationSummary[] | null>(null)
  const [error, setError] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    listConversations()
      .then((xs) => {
        if (cancelled) return
        setItems(xs)
        setError(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else setError(true)
      })
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      cancelled = true
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onSessionExpired])

  async function remove(c: ConversationSummary) {
    if (!window.confirm(`Xoá phiên "${c.title}"? Không khôi phục được; bản nháp đã tạo vẫn được giữ.`)) return
    try {
      await deleteConversation(c.id)
      setItems((xs) => xs?.filter((x) => x.id !== c.id) ?? null)
      setDeleteError(null)
      onDeleted(c.id)
    } catch (err) {
      if (err instanceof UnauthorizedError) onSessionExpired()
      else setDeleteError('Không xoá được phiên (có thể agent đang trả lời). Thử lại sau.')
    }
  }

  return (
    <div className="history" ref={rootRef}>
      <button
        type="button"
        className="secondary small"
        aria-expanded={open}
        aria-controls="history-list"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        Lịch sử
      </button>
      {open && (
        <div className="history-pop" id="history-list" role="region" aria-label="Lịch sử phiên">
          {error && <p className="error">Không tải được lịch sử.</p>}
          {deleteError && (
            <p className="error" role="alert">
              {deleteError}
            </p>
          )}
          {!error && items === null && <p className="muted-inline">Đang tải…</p>}
          {items?.length === 0 && <p className="muted-inline">Chưa có phiên nào.</p>}
          {items && items.length > 0 && (
            <ul>
              {items.map((c) => (
                <li key={c.id} className="history-row">
                  <button
                    type="button"
                    className={`history-item ${c.id === currentId ? 'on' : ''}`}
                    aria-current={c.id === currentId ? 'true' : undefined}
                    onClick={() => {
                      setOpen(false)
                      if (c.id !== currentId) onOpen(c.id)
                    }}
                  >
                    <span className="history-title">{c.title}</span>
                    <span className="muted-inline">
                      {when(c.updated_at)} · {Math.ceil(c.entries / 2)} lượt
                    </span>
                  </button>
                  <button
                    type="button"
                    className="history-delete"
                    aria-label={`Xoá phiên ${c.title}`}
                    title="Xoá phiên"
                    disabled={disabled && c.id === currentId}
                    onClick={() => void remove(c)}
                  >
                    Xoá
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

export default HistoryMenu
