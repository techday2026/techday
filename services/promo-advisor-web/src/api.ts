import { API_BASE_URL } from './config'
import type { AgentEvent, CampaignSummary, CampaignView, CampaignUpdate, DraftFull, Catalog, Conversation, ConversationSummary, DataInfo, DataTable, Draft, KnowledgeConfig } from './types'

const API = `${API_BASE_URL}/api/v1`

export class UnauthorizedError extends Error {}
export class NotFoundError extends Error {}

async function json<T>(res: Response): Promise<T> {
  if (res.status === 401) throw new UnauthorizedError('not authenticated')
  if (res.status === 404) throw new NotFoundError('not found')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}

export async function createConversation(): Promise<Conversation> {
  const res = await fetch(`${API}/conversations`, { method: 'POST', credentials: 'same-origin' })
  return json(res)
}

export async function getConversation(id: string): Promise<Conversation> {
  return json(await fetch(`${API}/conversations/${encodeURIComponent(id)}`, { credentials: 'same-origin' }))
}

export async function deleteConversation(id: string): Promise<void> {
  const res = await fetch(`${API}/conversations/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' })
  if (res.status === 401) throw new UnauthorizedError('not authenticated')
  if (res.status === 404) return // already gone
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}

export async function listConversations(): Promise<ConversationSummary[]> {
  return json(await fetch(`${API}/conversations?limit=30`, { credentials: 'same-origin' }))
}

export async function getCatalog(): Promise<Catalog> {
  const res = await fetch(`${API}/catalog`, { credentials: 'same-origin' })
  return json(res)
}

export async function getDataInfo(): Promise<DataInfo> {
  return json(await fetch(`${API}/data`, { credentials: 'same-origin' }))
}

export async function getDataTable(name: string, q: string, signal?: AbortSignal): Promise<DataTable> {
  const params = new URLSearchParams({ q, limit: '200' })
  const res = await fetch(`${API}/data/${encodeURIComponent(name)}?${params}`, { credentials: 'same-origin', signal })
  return json(res)
}

// Human-only: replace a dataset with a CSV file of the same columns (422 with the reason otherwise).
export async function importDataTable(name: string, csv: string): Promise<DataInfo> {
  const res = await fetch(`${API}/data/${encodeURIComponent(name)}/import`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'text/csv; charset=utf-8' },
    body: csv,
  })
  if (res.status === 422 || res.status === 413) {
    const body = (await res.json().catch(() => ({}))) as { detail?: unknown }
    throw new ValidationError(typeof body.detail === 'string' ? body.detail : 'File không hợp lệ')
  }
  return json(res)
}

export async function resetDataTable(name: string): Promise<DataInfo> {
  return json(await fetch(`${API}/data/${encodeURIComponent(name)}/reset`, { method: 'POST', credentials: 'same-origin' }))
}

export async function getDataCsv(name: string): Promise<string> {
  const res = await fetch(`${API}/data/${encodeURIComponent(name)}/csv`, { credentials: 'same-origin' })
  if (res.status === 401) throw new UnauthorizedError('not authenticated')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

export async function getDraft(draftId: string): Promise<DraftFull> {
  return json(await fetch(`${API}/drafts/${encodeURIComponent(draftId)}`, { credentials: 'same-origin' }))
}

// A new conversation that starts from this draft's plan ("Chỉnh kế hoạch").
export async function editDraft(draftId: string): Promise<Conversation> {
  const res = await fetch(`${API}/drafts/${encodeURIComponent(draftId)}/edit`, { method: 'POST', credentials: 'same-origin' })
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { detail?: string }
    throw new ConflictError(body.detail ?? 'conflict')
  }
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

export async function getKnowledgeConfig(): Promise<KnowledgeConfig> {
  return json(await fetch(`${API}/config`, { credentials: 'same-origin' }))
}

export class ValidationError extends Error {}

// value null resets a field to the kit default.
export async function updateKnowledgeConfig(changes: { path: string; value: number | boolean | null }[]): Promise<KnowledgeConfig> {
  const res = await fetch(`${API}/config`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ changes }),
  })
  if (res.status === 422) {
    const body = (await res.json().catch(() => ({}))) as { detail?: unknown }
    throw new ValidationError(typeof body.detail === 'string' ? body.detail : 'Giá trị không hợp lệ')
  }
  return json(res)
}

export async function listCampaigns(signal?: AbortSignal): Promise<CampaignSummary[]> {
  return json(await fetch(`${API}/campaigns`, { credentials: 'same-origin', signal }))
}

// null when the conversation has no running campaign yet (draft not approved).
export async function getCampaign(cid: string, day: number, draftId?: string | null, signal?: AbortSignal): Promise<CampaignView | null> {
  const params = new URLSearchParams({ day: String(day) })
  if (draftId) params.set('draft_id', draftId)
  const res = await fetch(`${API}/conversations/${encodeURIComponent(cid)}/campaign?${params}`, { credentials: 'same-origin', signal })
  if (res.status === 404) return null
  return json(res)
}

export class ConflictError extends Error {}

export async function updateCampaign(cid: string, draftId: string, day: number, update: CampaignUpdate): Promise<CampaignView> {
  const res = await fetch(`${API}/conversations/${encodeURIComponent(cid)}/campaign`, {
    method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ draft_id: draftId, day, ...update }),
  })
  if (res.status === 409 || res.status === 422) {
    const body = await res.json().catch(() => ({})) as { detail?: unknown }
    throw new ConflictError(typeof body.detail === 'string' ? body.detail : 'Giá trị không hợp lệ')
  }
  return json(res)
}

// Human-only update_campaign: apply a suggestion, pause / resume / end, or apply the latest estimate.
export async function campaignAction(cid: string, action: string, day: number, draftId?: string | null): Promise<CampaignView> {
  const res = await fetch(`${API}/conversations/${encodeURIComponent(cid)}/campaign/actions`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, day, ...(draftId ? { draft_id: draftId } : {}) }),
  })
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { detail?: string }
    throw new ConflictError(body.detail ?? 'conflict')
  }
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
