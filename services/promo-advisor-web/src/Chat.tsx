import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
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
}

export const SAMPLE_PROMPT =
  'Tiệm bánh mì ở Q1, 1 cửa hàng, muốn tăng giá trị đơn bằng combo bánh mì + nước, ngân sách 10 triệu, chạy 14 ngày'

type Props = {
  messages: ChatMessage[]
  busy: boolean
  ready: boolean
  onSend: (text: string) => void
}

function Trace({ items }: { items: TraceItem[] }) {
  if (items.length === 0) return null
  return (
    <details className="trace" open>
      <summary>Tool trace · agent đã gọi {items.length} tool</summary>
      <ol>
        {items.map((t) => (
          <li key={t.id} className={t.done ? (t.ok ? 'ok' : 'bad') : 'running'}>
            <span className="trace-icon" aria-hidden="true">
              {t.done ? (t.ok ? '✓' : '✕') : '…'}
            </span>
            <div>
              <code>{t.name}</code> <span className="muted-inline">{TOOL_LABEL[t.name] ?? ''}</span>
              {t.done && (
                <div className={t.ok ? 'trace-summary' : 'error'}>
                  {t.ok ? t.summary : t.error}
                  {t.durationMs != null && <span className="muted-inline"> · {t.durationMs} ms</span>}
                </div>
              )}
              <details className="trace-input">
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

function Chat({ messages, busy, ready, onSend }: Props) {
  const [draft, setDraft] = useState('')
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' })
  }, [messages])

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

  return (
    <section className="chat" aria-label="Chat với agent">
      <div className="chat-log" role="log" aria-live="polite">
        {messages.length === 0 && (
          <div className="msg assistant">
            <div className="bubble">
              <p>
                Chào bạn, mình là <b>Promo Advisor</b>. Bạn mô tả ngắn: <b>kinh doanh gì, muốn đạt gì, ngân sách
                bao nhiêu</b>. Mình tra benchmark, thiết kế voucher và tệp khách; <b>bạn</b> xác nhận, chỉnh và duyệt.
              </p>
              <div className="quick">
                <button type="button" className="chip" disabled={!ready || busy} onClick={() => onSend(SAMPLE_PROMPT)}>
                  Tiệm bánh mì (mẫu)
                </button>
              </div>
            </div>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            <div className="bubble">
              {m.role === 'assistant' && <Trace items={m.trace} />}
              {m.role === 'assistant' ? (
                <div className="md">
                  <Markdown remarkPlugins={[remarkGfm]}>{m.text}</Markdown>
                </div>
              ) : (
                <p>{m.text}</p>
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
            </div>
          </div>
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
          placeholder="Mô tả mục tiêu khuyến mãi… (Enter để gửi, Shift+Enter xuống dòng)"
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
