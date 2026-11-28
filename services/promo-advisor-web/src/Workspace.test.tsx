import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAMPLE_PROMPT } from './Chat'
import { CATALOG, PLAN_STATE } from './test/fixtures'
import { EMPTY_STATE, type AgentEvent, type PanelState } from './types'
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

const OLD_CONVERSATION = {
  id: 'old1',
  state: PLAN_STATE,
  transcript: [
    { role: 'user', text: '[UI] Ưu tiên ROI. Chạy lại design_plan với preference=roi.', trace: [] },
    {
      role: 'assistant',
      text: 'Bản ROI: giảm 8.000đ cho đơn từ 96.000đ.',
      trace: [{ id: 't1', name: 'design_plan', input: {}, ok: true, summary: 'plan v1 · 804 lượt', error: null, duration_ms: 9 }],
      error: null,
    },
  ],
}

const HISTORY = [
  { id: 'old1', title: 'Tiệm bánh mì ở Q1', created_at: '2026-11-28T07:00:00+00:00', updated_at: '2026-11-28T07:05:00+00:00', entries: 2 },
]

let fetchMock: ReturnType<typeof vi.fn>
let reply: (text: string) => PanelState

const sentTexts = () =>
  fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith('/messages'))
    .map(([, init]) => JSON.parse(String(init?.body)).text as string)

beforeEach(() => {
  window.history.replaceState(null, '', '/chat')
  reply = (text) => (text.includes('Chốt plan') ? { ...PLAN_STATE, draft: DRAFT } : PLAN_STATE)
  fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/catalog')) return Promise.resolve(json(200, CATALOG))
    if (url.includes('/conversations?limit=')) return Promise.resolve(json(200, HISTORY))
    if (url.endsWith('/conversations/old1') && init?.method === 'DELETE') return Promise.resolve(new Response(null, { status: 204 }))
    if (url.endsWith('/conversations/old1')) return Promise.resolve(json(200, OLD_CONVERSATION))
    if (url.endsWith('/conversations/gone')) return Promise.resolve(json(404, {}))
    if (url.endsWith('/api/v1/data'))
      return Promise.resolve(json(200, { source: 'team_csv', tables: [{ name: 'campaign_history', rows: 3000 }, { name: 'dim_merchant', rows: 400 }] }))
    if (url.includes('/api/v1/data/dim_merchant?')) {
      const q = new URL(url, 'http://x').searchParams.get('q') ?? ''
      const rows = [['M00001', 'Tiệm Trà Mây 001'], ['M00003', 'Coffee Nắng 003']].filter((r) => r.join(' ').includes(q))
      return Promise.resolve(json(200, { name: 'dim_merchant', columns: ['merchant_id', 'merchant_name'], rows, total: 400, matched: rows.length }))
    }
    if (url.endsWith('/conversations')) return Promise.resolve(json(201, { id: 'c1', state: EMPTY_STATE }))
    if (url.endsWith('/conversations/c1/messages')) {
      const text = JSON.parse(String(init?.body)).text as string
      return Promise.resolve(
        ndjson([
          { type: 'status', status: 'thinking' },
          { type: 'tool_start', id: 't1', name: 'design_plan', input: { budget: 10_000_000 } },
          { type: 'tool_end', id: 't1', name: 'design_plan', ok: true, duration_ms: 12, summary: 'plan v2 · 1.532 lượt' },
          { type: 'text', text: 'Plan v2 đã sẵn sàng. ' },
          { type: 'text', text: '**Bạn quyết:** chọn tệp.' },
          { type: 'state', state: reply(text) },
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

async function switchMode(name: 'Chủ quán' | 'Nội bộ') {
  fireEvent.click(await screen.findByRole('button', { name: /^Chế độ hiển thị/ }))
  fireEvent.click(await screen.findByRole('radio', { name: new RegExp(`^${name}`) }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

const OWNER_TITLE = 'Giảm 6.000đ cho đơn từ 42.000đ, chạy 14 ngày'

// "Nội bộ" shows the detailed tool output; "Chủ quán" (default) the plain 3-step panel.
async function sendSample(mode: 'internal' | 'owner' = 'internal') {
  render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
  if (mode === 'internal') await switchMode('Nội bộ')
  const sample = await screen.findByRole('button', { name: SAMPLE_PROMPT })
  await vi.waitFor(() => expect(sample).toBeEnabled())
  fireEvent.click(sample)
  await screen.findByRole('heading', { name: mode === 'internal' ? /Plan v2/ : OWNER_TITLE })
}

const decisionRow = () => screen.getAllByRole('group', { name: 'Bạn quyết' }).at(-1)!

describe('Workspace', () => {
  it('offers sample prompts, including one for an internal mock merchant', async () => {
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    const samples = within(await screen.findByRole('group', { name: 'Câu mẫu' }))
    expect(samples.getByRole('button', { name: SAMPLE_PROMPT })).toBeInTheDocument()
    expect(await samples.findByRole('button', { name: /Merchant M00003 \(Coffee Nắng 003\)/ })).toBeInTheDocument()
  })

  it('streams the reply, shows the tool trace and fills the plan panel', async () => {
    await sendSample()
    expect(screen.getByText(/Plan v2 đã sẵn sàng/)).toBeInTheDocument()
    expect(screen.getByText('Agent đã gọi 1 tool')).toBeInTheDocument()
    expect(screen.getByText('plan v2 · 1.532 lượt')).toBeInTheDocument()
    expect(screen.getByRole('meter', { name: 'Độ đầy đủ thông tin' })).toHaveAttribute('aria-valuenow', '66.7')
    expect(screen.getByText(/Không phải độ chính xác dự báo/)).toBeInTheDocument()
    // field sources: declared vs industry default
    const fields = within(screen.getByRole('list', { name: 'Thông tin merchant theo nguồn' }))
    expect(fields.getByText('✓ AOV: 35k')).toBeInTheDocument()
    expect(fields.getByText('≈ Tỷ lệ mua lại 30 ngày: 30%')).toBeInTheDocument()
    expect(screen.getByText('69.100')).toBeInTheDocument() // pool rounded to hundreds
    expect(screen.getByText('MOCK_SOURCE')).toBeInTheDocument()
    // CONSENT_UNVERIFIED is a footnote only, not a warning card entry
    expect(screen.queryByText('CONSENT_UNVERIFIED')).not.toBeInTheDocument()
    expect(screen.getByText(/chưa xác nhận nghĩa của cột/)).toBeInTheDocument()
    expect(screen.queryByText(/hoàn xu|tier|comeback/i)).not.toBeInTheDocument()
  })

  it('shows "Bạn quyết" chips under the latest reply and sends them as UI actions', async () => {
    await sendSample()
    const row = within(decisionRow())
    // current preference (balanced) is not offered again
    expect(row.queryByRole('button', { name: 'Cân bằng' })).not.toBeInTheDocument()
    fireEvent.click(row.getByRole('button', { name: 'Ưu tiên ROI' }))
    await vi.waitFor(() => expect(sentTexts()).toHaveLength(2))
    expect(sentTexts()[1]).toMatch(/^\[UI\] Ưu tiên ROI\. Chạy lại design_plan với preference=roi/)
    // the user bubble shows the short label, not the instruction
    expect(await screen.findByText('Ưu tiên ROI', { selector: '.msg.user p' })).toBeInTheDocument()
  })

  it('offers industry confirmation chips while the industry is only suggested', async () => {
    const suggested: PanelState = { ...EMPTY_STATE, industry_resolution: PLAN_STATE.industry_resolution }
    reply = () => suggested
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    const sample = await screen.findByRole('button', { name: SAMPLE_PROMPT })
    await vi.waitFor(() => expect(sample).toBeEnabled())
    fireEvent.click(sample)
    const row = within(await screen.findByRole('group', { name: 'Bạn quyết' }))
    reply = () => PLAN_STATE
    fireEvent.click(row.getByRole('button', { name: 'F&B – Nhà hàng / Quán ăn (gợi ý)' }))
    await vi.waitFor(() => expect(sentTexts()[1]).toContain('industry=fnb_restaurant, industry_confirmed=true'))
  })

  it('lets the human pick a target set, finalize, and approve the draft', async () => {
    await sendSample()
    fireEvent.click(screen.getByRole('button', { name: /^Hẹp/ }))
    expect(screen.getByRole('button', { name: /^Hẹp/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/Tệp: Đề xuất ~69.100 →/)).toBeInTheDocument()

    fireEvent.click(within(decisionRow()).getByRole('button', { name: 'Chốt plan → tạo draft (tệp Hẹp)' }))
    await vi.waitFor(() => expect(sentTexts().at(-1)).toContain('create_campaign_draft với tệp "narrow"'))

    const draftCard = (await screen.findByRole('heading', { name: /^Bản nháp campaign create_campaign_draft/ })).closest('section')!
    expect(within(draftCard).getByText('Chờ duyệt')).toBeInTheDocument()
    fireEvent.click(within(draftCard).getByRole('button', { name: 'Duyệt' }))
    expect(await within(draftCard).findByText('Đã duyệt')).toBeInTheDocument()
    expect(within(draftCard).queryByRole('button', { name: 'Duyệt' })).not.toBeInTheDocument()

    const who = (screen.getByRole('heading', { name: 'Ai quyết gì' }).closest('section'))!
    expect(within(who).getByText(/Chọn tệp khách/).textContent).toContain('(đã làm)')
    expect(within(who).getByText(/Duyệt draft/).textContent).toContain('(đã làm)')
  })

  it('sends edited inputs from the form as one UI action', async () => {
    await sendSample()
    fireEvent.click(screen.getByRole('button', { name: 'Thông tin đầu vào' }))
    const form = within(screen.getByRole('form', { name: 'Thông tin đầu vào Bạn quyết' }))
    fireEvent.change(form.getByLabelText('AOV (đ)'), { target: { value: '45000' } })
    fireEvent.change(form.getByLabelText('Tỉnh / thành phố'), { target: { value: 'Hồ Chí Minh' } })
    fireEvent.change(form.getByLabelText('Quận / huyện'), { target: { value: 'Quận 1' } })
    fireEvent.click(form.getByRole('button', { name: 'Chạy plan' }))
    await vi.waitFor(() => expect(sentTexts()).toHaveLength(2))
    const text = sentTexts()[1]
    expect(text).toMatch(/^\[UI\] Người dùng sửa thông tin đầu vào qua form\./)
    expect(text).toContain('"aov":45000')
    expect(text).toContain('"industry":"fnb_restaurant","industry_confirmed":true')
    expect(text).toContain('Khu vực: Hồ Chí Minh|Quận 1')
  })

  it('opens the raw data viewer on the team CSVs and filters rows', async () => {
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    await switchMode('Nội bộ')
    expect(await screen.findByText(/Data: CSV của team · 400 merchant · 3\.000 campaign/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xem data thô' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Data thô' }))
    // dim_merchant is listed first even though the API returns it second
    expect(dialog.getByLabelText('Bảng')).toHaveValue('dim_merchant')
    expect(await dialog.findByText('Coffee Nắng 003')).toBeInTheDocument()
    fireEvent.change(dialog.getByLabelText('Lọc dòng'), { target: { value: 'M00003' } })
    expect(await dialog.findByText('1 / 400 dòng · hiện 1 dòng đầu')).toBeInTheDocument()
    expect(dialog.queryByText('Tiệm Trà Mây 001')).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('reopens the last conversation with its transcript after a reload', async () => {
    localStorage.setItem('promo-advisor:conversation', 'old1')
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    expect(await screen.findByText('Bản ROI: giảm 8.000đ cho đơn từ 96.000đ.')).toBeInTheDocument()
    expect(screen.getByText('Ưu tiên ROI', { selector: '.msg.user p' })).toBeInTheDocument()
    expect(screen.getByText('plan v1 · 804 lượt')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: OWNER_TITLE })).toBeInTheDocument()
    expect(fetchMock.mock.calls.some(([u, i]) => String(u).endsWith('/conversations') && i?.method === 'POST')).toBe(false)
  })

  it('opens a past conversation from the history menu, and starts fresh when the saved one is gone', async () => {
    localStorage.setItem('promo-advisor:conversation', 'gone')
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    await vi.waitFor(() => expect(localStorage.getItem('promo-advisor:conversation')).toBe('c1'))

    fireEvent.click(screen.getByRole('button', { name: 'Lịch sử' }))
    const list = within(await screen.findByRole('region', { name: 'Lịch sử phiên' }))
    fireEvent.click(await list.findByRole('button', { name: /^Tiệm bánh mì ở Q1/ }))
    expect(await screen.findByText('Bản ROI: giảm 8.000đ cho đơn từ 96.000đ.')).toBeInTheDocument()
    expect(localStorage.getItem('promo-advisor:conversation')).toBe('old1')
  })

  it('deletes a conversation from the history and starts a new one when it was open', async () => {
    localStorage.setItem('promo-advisor:conversation', 'old1')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    await screen.findByText('Bản ROI: giảm 8.000đ cho đơn từ 96.000đ.')

    fireEvent.click(screen.getByRole('button', { name: 'Lịch sử' }))
    const list = within(await screen.findByRole('region', { name: 'Lịch sử phiên' }))
    fireEvent.click(await list.findByRole('button', { name: 'Xoá phiên Tiệm bánh mì ở Q1' }))
    expect(confirm).toHaveBeenCalled()
    await vi.waitFor(() => expect(list.queryByRole('button', { name: /^Tiệm bánh mì ở Q1/ })).not.toBeInTheDocument())
    expect(fetchMock.mock.calls.some(([u, i]) => String(u).endsWith('/conversations/old1') && i?.method === 'DELETE')).toBe(true)
    // the open conversation was deleted: a new one replaces it
    await vi.waitFor(() => expect(localStorage.getItem('promo-advisor:conversation')).toBe('c1'))
    expect(screen.queryByText('Bản ROI: giảm 8.000đ cho đơn từ 96.000đ.')).not.toBeInTheDocument()
    confirm.mockRestore()
  })
})
