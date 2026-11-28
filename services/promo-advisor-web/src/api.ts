import { API_BASE_URL } from './config'
import type { AgentEvent, Draft, PanelState } from './types'

const API = `${API_BASE_URL}/api/v1`

export class UnauthorizedError extends Error {}

async function json<T>(res: Response): Promise<T> {
  if (res.status === 401) throw new UnauthorizedError('not authenticated')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}

export async function createConversation(): Promise<{ id: string; state: PanelState }> {
  const res = await fetch(`${API}/conversations`, { method: 'POST', credentials: 'same-origin' })
  return json(res)
}

export async function decideDraft(draftId: string, decision: 'approve' | 'reject'): Promise<Draft> {
  const res = await fetch(`${API}/drafts/${encodeURIComponent(draftId)}/${decision}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  return json(res)
}

// Splits an NDJSON byte stream into parsed events; a partial trailing line waits for the next chunk.
export function createNdjsonParser(onEvent: (e: AgentEvent) => void) {
  const decoder = new TextDecoder()
  let buffer = ''
  return {
    push(chunk: Uint8Array) {
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) if (line.trim()) onEvent(JSON.parse(line) as AgentEvent)
    },
    end() {
      buffer += decoder.decode()
      if (buffer.trim()) onEvent(JSON.parse(buffer) as AgentEvent)
      buffer = ''
    },
  }
}

export async function sendMessage(
  conversationId: string,
  text: string,
  onEvent: (e: AgentEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${API}/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal,
  })
  if (res.status === 401) throw new UnauthorizedError('not authenticated')
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
  const parser = createNdjsonParser(onEvent)
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parser.push(value)
  }
  parser.end()
}
