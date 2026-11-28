import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { TOOL_LABEL } from './format'

export type TraceItem = {
  id: string
  name: string
  input: unknown
  done: boolean
  ok?: boolean
  summary?: string
  error?: string
  durationMs?: number
}

export type ChatMessage = {
  id: number
  role: 'user' | 'assistant'
  text: string
  trace: TraceItem[]
  error?: string
  pending?: boolean
  status?: 'thinking' | 'tool'
  // Shown only in this browser (e.g. "Giữ nguyên plan"); never sent to the agent.
  local?: boolean
}

export type ChipRow = { label: string; items: { label: string; onClick: () => void }[] }

export const SAMPLE_PROMPT =
  'Tiệm bánh mì ở Q1, 1 cửa hàng, muốn tăng giá trị đơn bằng combo bánh mì + nước, ngân sách 10 triệu, chạy 14 ngày'

type Props = {
  messages: ChatMessage[]
  busy: boolean
  ready: boolean
  internal: boolean
  examples: string[]
  chips: ChipRow | null
  onSend: (text: string) => void
}

function Trace({ items, internal }: { items: TraceItem[]; internal: boolean }) {
  if (items.length === 0) return null
  const failed = items.some((t) => t.done && !t.ok)
  return (
    <details className="trace" open>
      <summary>
        Agent đã gọi {items.length} tool{failed ? ' (có lỗi)' : ''}
      </summary>
      <ol>
        {items.map((t) => (
          <li key={t.id} className={t.done ? (t.ok ? 'ok' : 'bad') : 'running'}>
            <span className="trace-icon" aria-hidden="true">
              {t.done ? (t.ok ? '✓' : '✕') : '…'}
            </span>
            <div>
              <code>{t.name}</code>{' '}
              {t.done ? (
                <span className={t.ok ? 'trace-summary' : 'trace-error'}>{t.ok ? t.summary : `lỗi: ${t.error}`}</span>
              ) : (
                <span className="muted-inline">{TOOL_LABEL[t.name] ?? ''}…</span>
              )}
              {internal && t.durationMs != null && <span className="muted-inline"> · {t.durationMs} ms</span>}
              <details className="trace-input" open={internal}>
                <summary>input</summary>
                <pre>{JSON.stringify(t.input, null, 2)}</pre>
              </details>
            </div>
          </li>
        ))}
      </ol>
    </details>
  )
}

function Chips({ row, disabled }: { row: ChipRow; disabled: boolean }) {
  return (
    <div className="qr" role="group" aria-label={row.label}>
      <span className="qr-label">{row.label}</span>
      {row.items.map((c) => (
        <button key={c.label} type="button" className="chip" disabled={disabled} onClick={c.onClick}>
          {c.label}
        </button>
      ))}
    </div>
  )
}

function Bubble({ m, internal, children }: { m: ChatMessage; internal: boolean; children?: ReactNode }) {
  const user = m.role === 'user'
  return (
    <div className={`msg ${m.role}`}>
      <div className="avatar" aria-hidden="true">
        {user ? 'Bạn' : 'AI'}
      </div>
      <div className="bubble">
        <div className="who">{user ? 'Người quyết' : 'Agent'}</div>
        {!user && <Trace items={m.trace} internal={internal} />}
        {user ? (
          <p>{m.text}</p>
        ) : (
          <div className="md">
            <Markdown remarkPlugins={[remarkGfm]}>{m.text}</Markdown>
          </div>
        )}
        {m.pending && (
          <p className="muted-inline" role="status">
            {m.status === 'tool' ? 'Agent đang chạy tool…' : 'Agent đang suy nghĩ…'}
          </p>
        )}
        {m.error && (
          <p className="error" role="alert">
            {m.error}
          </p>
        )}
        {children}
      </div>
    </div>
  )
}

function Chat({ messages, busy, ready, internal, examples, chips, onSend }: Props) {
  const [draft, setDraft] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [messages, chips])

  function submit() {
    const text = draft.trim()
    if (!text || busy || !ready) return
    setDraft('')
    onSend(text)
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  const welcome: ChatMessage = { id: 0, role: 'assistant', text: '', trace: [] }

  return (
    <section className="chat" aria-label="Chat với agent">
      <div className="chat-log" role="log" aria-live="polite">
        <Bubble m={welcome} internal={internal}>
          <p>
            Chào bạn! Mình là <b>Promotion Advisor</b>. Bạn mô tả merchant, mục tiêu và ngân sách; mình gọi các tool
            (script của team DA, chạy trên server với dữ liệu mô phỏng) để tra benchmark, thiết kế voucher, tính tệp
            khách và soạn draft. <b>Mọi quyết định do bạn chốt</b>, kể cả duyệt draft.
          </p>
          <p className="muted-inline">Agent dùng LLM để hiểu câu chat và giải thích; mọi con số đến từ tool.</p>
          {messages.length === 0 && (
            <Chips
              row={{ label: 'Câu mẫu', items: examples.map((e) => ({ label: e, onClick: () => onSend(e) })) }}
              disabled={!ready || busy}
            />
          )}
        </Bubble>
        {messages.map((m) => (
          <Bubble key={m.id} m={m} internal={internal}>
            {chips && m === lastAssistant && !m.pending && <Chips row={chips} disabled={busy} />}
          </Bubble>
        ))}
        <div ref={endRef} />
      </div>
      <div className="composer">
        <label htmlFor="composer-input" className="visually-hidden">
          Tin nhắn cho agent
        </label>
        <textarea
          id="composer-input"
          rows={2}
          placeholder="Mô tả merchant, mục tiêu, ngân sách… (Enter để gửi, Shift+Enter xuống dòng)"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={!ready}
        />
        <button type="button" className="primary" onClick={submit} disabled={busy || !ready || !draft.trim()}>
          Gửi
        </button>
      </div>
    </section>
  )
}

export default Chat
