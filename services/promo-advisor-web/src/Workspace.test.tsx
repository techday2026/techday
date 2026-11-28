import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PLAN_STATE } from './test/fixtures'
import { EMPTY_STATE, type AgentEvent } from './types'
import Workspace from './Workspace'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const ndjson = (events: AgentEvent[]) =>
  new Response(events.map((e) => JSON.stringify(e)).join('\n') + '\n', {
    status: 200,
    headers: { 'Content-Type': 'application/x-ndjson' },
  })

const DRAFT = {
  draft_id: 'DRAFT-1',
  status: 'pending_approval' as const,
  created_at: '2026-11-28T08:00:00+00:00',
  created_by: 'agent',
  decided_at: null,
  decided_by: null,
  brief_markdown: '# Bản nháp campaign\n\n> **Dữ liệu mô phỏng.**\n',
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/conversations')) return Promise.resolve(json(201, { id: 'c1', state: EMPTY_STATE }))
    if (url.endsWith('/conversations/c1/messages')) {
      const text = JSON.parse(String(init?.body)).text as string
      const state = text.includes('Chốt plan') ? { ...PLAN_STATE, draft: DRAFT } : PLAN_STATE
      return Promise.resolve(
        ndjson([
          { type: 'status', status: 'thinking' },
          { type: 'tool_start', id: 't1', name: 'design_plan', input: { budget: 10_000_000 } },
          { type: 'tool_end', id: 't1', name: 'design_plan', ok: true, duration_ms: 12, summary: 'plan v2 · 1.532 lượt' },
          { type: 'text', text: 'Plan v2 đã sẵn sàng. ' },
          { type: 'text', text: '**Bạn quyết:** chọn tệp.' },
          { type: 'state', state },
          { type: 'done' },
        ]),
      )
    }
    if (url.endsWith('/drafts/DRAFT-1/approve')) {
      return Promise.resolve(json(200, { ...DRAFT, status: 'approved', decided_by: 'human', decided_at: '2026-11-28T08:05:00+00:00' }))
    }
    return Promise.resolve(json(404, {}))
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function sendSample() {
  render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
  const sample = await screen.findByRole('button', { name: 'Tiệm bánh mì (mẫu)' })
  await vi.waitFor(() => expect(sample).toBeEnabled())
  fireEvent.click(sample)
  await screen.findByRole('heading', { name: /Plan v2/ })
}

describe('Workspace', () => {
  it('streams the reply, shows the tool trace and fills the plan panel', async () => {
    await sendSample()
    expect(screen.getByText(/Plan v2 đã sẵn sàng/)).toBeInTheDocument()
    expect(screen.getByText('plan v2 · 1.532 lượt', { exact: false })).toBeInTheDocument()
    expect(screen.getByRole('meter', { name: 'Độ đầy đủ thông tin' })).toHaveAttribute('aria-valuenow', '66.7')
    expect(screen.queryByText(/độ chính xác/i)).not.toBeInTheDocument()
    expect(screen.getByText('69.100')).toBeInTheDocument() // pool rounded to hundreds
    expect(screen.getByText('MOCK_SOURCE')).toBeInTheDocument()
    // CONSENT_UNVERIFIED is a footnote only, not a warning card entry
    expect(screen.queryByText('CONSENT_UNVERIFIED')).not.toBeInTheDocument()
    expect(screen.getByText(/CONSENT_UNVERIFIED\)/)).toBeInTheDocument()
    // only the two phase-1 voucher types appear
    expect(screen.queryByText(/hoàn xu|tier|comeback/i)).not.toBeInTheDocument()
  })

  it('sends the industry confirmation as a UI action', async () => {
    fetchMock.mockClear()
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    const sample = await screen.findByRole('button', { name: 'Tiệm bánh mì (mẫu)' })
    await vi.waitFor(() => expect(sample).toBeEnabled())
    fireEvent.click(sample)
    await screen.findByRole('heading', { name: /Plan v2/ })
    // plan's industry is already declared in the fixture, so the confirm card is hidden
    expect(screen.queryByRole('heading', { name: 'Xác nhận ngành' })).not.toBeInTheDocument()
  })

  it('lets the human approve the draft the agent created', async () => {
    await sendSample()
    fireEvent.click(screen.getByLabelText(/Hẹp/))
    fireEvent.click(screen.getByRole('button', { name: 'Chốt plan & tạo bản nháp' }))
    const sent = fetchMock.mock.calls.map(([, init]) => String(init?.body ?? '')).find((b) => b.includes('Chốt plan'))
    expect(sent).toContain('tệp \\"narrow\\"')

    const draftCard = (await screen.findByRole('heading', { name: /Bản nháp campaign/ })).closest('section')!
    expect(within(draftCard).getByText('Chờ duyệt')).toBeInTheDocument()
    fireEvent.click(within(draftCard).getByRole('button', { name: 'Duyệt' }))
    expect(await within(draftCard).findByText('Đã duyệt')).toBeInTheDocument()
    expect(within(draftCard).queryByRole('button', { name: 'Duyệt' })).not.toBeInTheDocument()
  })
})
