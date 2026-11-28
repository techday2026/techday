import { useCallback, useEffect, useRef, useState } from 'react'
import { UnauthorizedError, createConversation, decideDraft, sendMessage } from './api'
import Chat, { type ChatMessage } from './Chat'
import PlanPanel from './PlanPanel'
import { EMPTY_STATE, type AgentEvent, type PanelState, type TargetSetName } from './types'

type Props = { onLogout: () => void; onSessionExpired: () => void }

// "[UI] ..." messages are button clicks; show them without the marker the agent reads.
const displayText = (text: string) => text.replace(/^\[UI\]\s*/, '')

function Workspace({ onLogout, onSessionExpired }: Props) {
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [startError, setStartError] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [panel, setPanel] = useState<PanelState>(EMPTY_STATE)
  const [busy, setBusy] = useState(false)
  const [deciding, setDeciding] = useState(false)
  const [chosenTarget, setChosenTarget] = useState<TargetSetName>('recommended')
  const nextId = useRef(1)
  const abortRef = useRef<AbortController | null>(null)

  // Bumped by "Bắt đầu lại": each value is one fresh conversation.
  const [session, setSession] = useState(0)

  useEffect(() => {
    let cancelled = false
    createConversation()
      .then((conv) => {
        if (cancelled) return
        setConversationId(conv.id)
        setPanel(conv.state)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof UnauthorizedError) onSessionExpired()
        else setStartError('Không tạo được phiên làm việc. Tải lại trang để thử lại.')
      })
    return () => {
      cancelled = true
      abortRef.current?.abort()
    }
  }, [session, onSessionExpired])

  function restart() {
    setStartError(null)
    setConversationId(null)
    setMessages([])
    setPanel(EMPTY_STATE)
    setChosenTarget('recommended')
    setSession((n) => n + 1)
  }

  const send = useCallback(
    async (text: string) => {
      if (!conversationId || busy) return
      const userMsg: ChatMessage = { id: nextId.current++, role: 'user', text: displayText(text), trace: [] }
      const replyId = nextId.current++
      setMessages((ms) => [...ms, userMsg, { id: replyId, role: 'assistant', text: '', trace: [], pending: true }])
      setBusy(true)
      const update = (fn: (m: ChatMessage) => ChatMessage) =>
        setMessages((ms) => ms.map((m) => (m.id === replyId ? fn(m) : m)))

      const onEvent = (e: AgentEvent) => {
        switch (e.type) {
          case 'text':
            update((m) => ({ ...m, text: m.text + e.text }))
            break
          case 'status':
            update((m) => ({ ...m, status: e.status }))
            break
          case 'tool_start':
            update((m) => ({ ...m, trace: [...m.trace, { id: e.id, name: e.name, input: e.input, done: false }] }))
            break
          case 'tool_end':
            update((m) => ({
              ...m,
              trace: m.trace.map((t) =>
                t.id === e.id
                  ? { ...t, done: true, ok: e.ok, summary: e.summary, error: e.error, durationMs: e.duration_ms }
                  : t,
              ),
            }))
            break
          case 'state':
            setPanel(e.state)
            break
          case 'error':
            update((m) => ({ ...m, error: e.message }))
            break
          default:
            break
        }
      }

      const controller = new AbortController()
      abortRef.current = controller
      try {
        await sendMessage(conversationId, text, onEvent, controller.signal)
      } catch (err) {
        if (controller.signal.aborted) return
        if (err instanceof UnauthorizedError) {
          onSessionExpired()
          return
        }
        update((m) => ({ ...m, error: 'Mất kết nối với máy chủ. Gửi lại tin nhắn để thử lại.' }))
      } finally {
        update((m) => ({ ...m, pending: false }))
        setBusy(false)
      }
    },
    [busy, conversationId, onSessionExpired],
  )

  const decide = useCallback(
    async (decision: 'approve' | 'reject') => {
      const draft = panel.draft
      if (!draft) return
      setDeciding(true)
      try {
        const updated = await decideDraft(draft.draft_id, decision)
        setPanel((p) => ({ ...p, draft: updated }))
      } catch (err) {
        if (err instanceof UnauthorizedError) onSessionExpired()
        else window.alert('Không cập nhật được bản nháp. Thử lại.')
      } finally {
        setDeciding(false)
      }
    },
    [onSessionExpired, panel.draft],
  )

  return (
    <div className="workspace">
      <header className="topbar">
        <strong>Promo Advisor</strong>
        <span className="badge strong">Dữ liệu mô phỏng</span>
        <span className="topbar-spacer" />
        <button type="button" className="secondary" onClick={restart} disabled={busy}>
          Bắt đầu lại
        </button>
        <button type="button" className="secondary" onClick={onLogout}>
          Đăng xuất
        </button>
      </header>
      {startError && (
        <p className="error banner" role="alert">
          {startError}
        </p>
      )}
      <main className="split">
        <Chat messages={messages} busy={busy} ready={conversationId !== null} onSend={(t) => void send(t)} />
        <PlanPanel
          state={panel}
          busy={busy || !conversationId}
          chosenTarget={chosenTarget}
          onChooseTarget={setChosenTarget}
          onSend={(t) => void send(t)}
          onDecide={(d) => void decide(d)}
          deciding={deciding}
        />
      </main>
    </div>
  )
}

export default Workspace
