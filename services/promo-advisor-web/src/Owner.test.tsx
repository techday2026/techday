// "Chủ quán" mode (kit v3.1) and the running-campaign screen (v3.2) with a mocked API.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAMPLE_PROMPT } from './Chat'
import { CAMPAIGN_DAY7, CAMPAIGN_NARROWED, ESTIMATE_7K } from './test/campaign'
import { CATALOG, PLAN_STATE } from './test/fixtures'
import { EMPTY_STATE, type AgentEvent, type PanelState } from './types'
import ConfigPage from './ConfigScreen'
import Workspace from './Workspace'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const DRAFT = {
  draft_id: 'DRAFT-1',
  status: 'pending_approval' as const,
  created_at: '2026-11-28T08:00:00+00:00',
  created_by: 'agent',
  decided_at: null,
  decided_by: null,
  brief_markdown: 'KẾ HOẠCH KHUYẾN MÃI',
}
const RUNNING = { campaign_id: 'REPLAY_BM_01', draft_id: 'DRAFT-1', status: 'running' as const, applied: [] }
const OWNER_TITLE = 'Giảm 6.000đ cho đơn từ 42.000đ, chạy 14 ngày'
const SUMMARY = {
  conversation_id: 'c1',
  title: 'Tiệm bánh mì ở Q1',
  merchant_name: 'Tiệm bánh mì A',
  campaign_id: 'REPLAY_BM_01',
  draft_id: 'DRAFT-1',
  kind: 'campaign',
  status: 'running',
  available: true,
  is_current: true,
  created_at: '2026-11-28T08:00:00+00:00',
  started_at: '2026-11-28T08:05:00+00:00',
  updated_at: '2026-11-28T08:05:00+00:00',
  applied_count: 0,
  objective: 'increase_aov',
  budget_vnd: 10_000_000,
  days: 14,
  primary: PLAN_STATE.plan!.primary,
}
const ENDED_ROW = {
  ...SUMMARY,
  conversation_id: 'old9',
  draft_id: 'DRAFT-9',
  title: 'Quán trà Mây',
  merchant_name: 'Quán trà Mây',
  status: 'ended',
  applied_count: 2,
}
const PENDING_ROW = {
  ...SUMMARY,
  conversation_id: 'old7',
  draft_id: 'DRAFT-7',
  kind: 'draft',
  title: 'Tiệm cơm Gió',
  merchant_name: 'Tiệm cơm Gió',
  status: 'pending_approval',
  is_current: false,
  started_at: null,
}

// Sidebar "Chương trình" opens the list; the row of this conversation opens its dashboard.
async function openCampaign() {
  fireEvent.click(await screen.findByRole('button', { name: /^Chương trình/ }))
  const list = within(await screen.findByRole('list', { name: 'Danh sách chương trình' }))
  fireEvent.click(list.getByRole('button', { name: /Tiệm bánh mì A/ }))
}

let fetchMock: ReturnType<typeof vi.fn>
let reply: (text: string) => PanelState
let serverState: PanelState
let noCampaigns: boolean

const calls = (suffix: string) => fetchMock.mock.calls.filter(([u]) => String(u).includes(suffix))
const sentTexts = () => calls('/messages').map(([, init]) => JSON.parse(String(init?.body)).text as string)

beforeEach(() => {
  window.history.replaceState(null, '', '/chat')
  serverState = EMPTY_STATE
  noCampaigns = false
  reply = (text) => (text.includes('Chốt plan') ? { ...PLAN_STATE, draft: DRAFT } : PLAN_STATE)
  fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/drafts/DRAFT-1') || url.endsWith('/drafts/DRAFT-9')) {
      const old = url.endsWith('/drafts/DRAFT-9')
      return Promise.resolve(json(200, { ...DRAFT, status: 'approved', draft_id: old ? 'DRAFT-9' : 'DRAFT-1', conversation_id: old ? 'old9' : 'c1', payload: {} }))
    }
    if (url.endsWith('/catalog')) return Promise.resolve(json(200, CATALOG))
    if (url.endsWith('/api/v1/data')) return Promise.resolve(json(200, { source: 'team_csv', tables: [] }))
    if (url.includes('/conversations?limit=')) return Promise.resolve(json(200, []))
    if (url.endsWith('/conversations')) return Promise.resolve(json(201, { id: 'c1', state: serverState }))
    if (url.endsWith('/conversations/c1')) return Promise.resolve(json(200, { id: 'c1', state: serverState, transcript: [] }))
    if (url.endsWith('/api/v1/campaigns')) {
      if (noCampaigns) return Promise.resolve(json(200, []))
      const rows = serverState.campaign ? [{ ...SUMMARY, status: serverState.campaign.status }] : []
      return Promise.resolve(json(200, [...rows, ENDED_ROW, PENDING_ROW, { ...PENDING_ROW, draft_id: 'DRAFT-8', status: 'rejected', merchant_name: 'Quán bị từ chối' }]))
    }
    if (url.endsWith('/drafts/DRAFT-7')) {
      return Promise.resolve(
        json(200, {
          ...DRAFT,
          draft_id: 'DRAFT-7',
          conversation_id: 'old7',
          brief_markdown: '# Bản nháp campaign',
          payload: {
            plan_inputs: { objective: 'increase_aov', budget_vnd: 10_000_000, days: 14 },
            option: PLAN_STATE.plan!.primary,
            secondary: null,
            target_set: 'recommended',
            target: PLAN_STATE.target!.options[0].targeting.recommended,
            warnings: [{ code: 'LIABILITY_HIGH', message: 'x' }],
          },
        }),
      )
    }
    if (url.endsWith('/drafts/DRAFT-7/edit')) {
      serverState = { ...PLAN_STATE, source_draft: 'DRAFT-7' }
      return Promise.resolve(json(201, { id: 'new1', state: serverState, transcript: [] }))
    }
    if (url.endsWith('/conversations/new1')) return Promise.resolve(json(200, { id: 'new1', state: serverState, transcript: [] }))
    if (url.endsWith('/conversations/new1/messages')) {
      return Promise.resolve(
        new Response([{ type: 'text', text: 'Kế hoạch hiện tại: giảm 6.000đ…' }, { type: 'state', state: serverState }, { type: 'done' }].map((e) => JSON.stringify(e)).join('\n') + '\n'),
      )
    }
    if (url.endsWith('/drafts/DRAFT-7/approve')) {
      return Promise.resolve(json(200, { ...DRAFT, draft_id: 'DRAFT-7', status: 'approved', decided_by: 'human' }))
    }
    if (url.includes('/conversations/old7/campaign?')) {
      return Promise.resolve(json(200, { ...CAMPAIGN_DAY7, campaign: { ...RUNNING, draft_id: 'DRAFT-7' } }))
    }
    if (url.endsWith('/conversations/old7')) {
      return Promise.resolve(json(200, { id: 'old7', state: { ...PLAN_STATE, draft: { ...DRAFT, draft_id: 'DRAFT-7' } }, transcript: [] }))
    }
    if (url.endsWith('/conversations/old9')) {
      return Promise.resolve(json(200, { id: 'old9', state: { ...PLAN_STATE, campaign: { ...RUNNING, status: 'ended' } }, transcript: [] }))
    }
    if (url.includes('/conversations/c1/campaign?')) {
      if (!serverState.campaign) return Promise.resolve(json(404, { detail: 'chưa có chương trình' }))
      return Promise.resolve(json(200, { ...CAMPAIGN_DAY7, campaign: serverState.campaign }))
    }
    if (url.endsWith('/conversations/c1/campaign/actions')) {
      const { action } = JSON.parse(String(init?.body)) as { action: string }
      if (action === 'narrow') {
        serverState = { ...serverState, campaign: CAMPAIGN_NARROWED.campaign }
        return Promise.resolve(json(200, CAMPAIGN_NARROWED))
      }
      const entry = { day: 7, action, label: 'Áp dụng chỉnh theo ước tính' }
      serverState = { ...serverState, campaign: { ...RUNNING, applied: [entry] }, estimate: null }
      return Promise.resolve(json(200, { ...CAMPAIGN_DAY7, campaign: serverState.campaign, entry }))
    }
    if (url.endsWith('/conversations/c1/messages')) {
      const text = JSON.parse(String(init?.body)).text as string
      serverState = reply(text)
      const events: AgentEvent[] = [
        { type: 'text', text: 'Mình đề xuất giảm 6.000đ. **Bước tiếp theo:** chọn đối tượng.' },
        { type: 'state', state: serverState },
        { type: 'done' },
      ]
      return Promise.resolve(new Response(events.map((e) => JSON.stringify(e)).join('\n') + '\n', { status: 200 }))
    }
    if (url.endsWith('/drafts/DRAFT-1/approve')) {
      serverState = { ...PLAN_STATE, draft: { ...DRAFT, status: 'approved' }, campaign: RUNNING }
      return Promise.resolve(json(200, { ...DRAFT, status: 'approved', decided_by: 'human', decided_at: '2026-11-28T08:05:00+00:00' }))
    }
    return Promise.resolve(json(404, {}))
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

async function sendSample() {
  render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
  const sample = await screen.findByRole('button', { name: SAMPLE_PROMPT })
  await vi.waitFor(() => expect(sample).toBeEnabled())
  fireEvent.click(sample)
  await screen.findByRole('heading', { name: OWNER_TITLE })
}

const step = (name: RegExp) => screen.getByRole('button', { name })

describe('Chủ quán mode', () => {
  it('shows the plan in plain words: summary card, 3 steps, no technical codes', async () => {
    await sendSample()
    const summary = screen.getByRole('heading', { name: OWNER_TITLE }).closest('section')!
    expect(within(summary).getByText('Voucher phát ra')).toBeInTheDocument()
    expect(within(summary).getByText('18.462')).toBeInTheDocument() // primary + secondary stock
    expect(within(summary).getByText(/Độ chắc chắn: Chắc/)).toBeInTheDocument()
    expect(within(summary).getByText(/Bạn đã cung cấp 2\/3 thông tin/)).toBeInTheDocument()

    // the plan already has an audience, so step ② is open; open ① to read the offer
    expect(step(/Đối tượng khách hàng/)).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(step(/Chương trình ưu đãi/))
    expect(screen.getByText('Ưu đãi chính · 70% ngân sách')).toBeInTheDocument()
    expect(screen.getAllByText(/cứ ~12 voucher phát ra thì 1 cái được dùng/).length).toBeGreaterThan(0)
    expect(screen.getByText(/Cách này giúp khách mua nhiều hơn mỗi lần/)).toBeInTheDocument()
    // plain notes instead of codes; internal-only notes stay hidden
    expect(screen.getByText(/Nếu khách dùng nhiều hơn dự kiến, chi phí có thể vượt ngân sách/)).toBeInTheDocument()
    expect(screen.queryByText('MOCK_SOURCE')).not.toBeInTheDocument()
    expect(screen.queryByText('LIABILITY_HIGH')).not.toBeInTheDocument()
    expect(screen.queryByText(/is_consent/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cấu hình (Nội bộ)' })).not.toBeInTheDocument()
  })

  it('sends quick adjustments with the plain labels from ui_copy', async () => {
    await sendSample()
    fireEvent.click(step(/Chương trình ưu đãi/))
    fireEvent.click(within(screen.getByRole('group', { name: 'Chỉnh nhanh ưu đãi' })).getByRole('button', { name: 'Tiết kiệm hơn' }))
    await vi.waitFor(() => expect(sentTexts().at(-1)).toMatch(/preference=roi/))
  })

  it('describes the audience along the 6 dimensions with a fit meter, then submits for approval and approves', async () => {
    await sendSample()
    fireEvent.click(step(/Đối tượng khách hàng/))
    const rec = screen.getByRole('heading', { name: 'Gợi ý của trợ lý' }).closest('article')!
    expect(within(rec).getByText('nhắm tới khoảng 69.100 người')).toBeInTheDocument()
    expect(within(rec).getByText('Vị trí')).toBeInTheDocument()
    expect(within(rec).getByText('Hồ Chí Minh – Quận 1')).toBeInTheDocument()
    expect(within(rec).getByText('Người chưa từng mua ở quán')).toBeInTheDocument()
    expect(within(rec).getByText('Chưa có dữ liệu')).toBeInTheDocument()
    expect(within(rec).getByRole('meter', { name: 'Độ vừa của đối tượng' })).toHaveAttribute('aria-valuetext', 'Vừa đủ')

    const narrow = screen.getByRole('heading', { name: 'Ít người, chắc khách hơn' }).closest('article')!
    expect(within(narrow).getByRole('meter')).toHaveAttribute('aria-valuetext', 'Quá ít người so với số voucher')
    fireEvent.click(within(narrow).getByRole('button', { name: /Chọn/ }))
    expect(within(narrow).getByRole('button', { name: '✓ Đang dùng' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(step(/Xem lại & gửi duyệt/))
    expect(screen.getByText('Ít người, chắc khách hơn · nhắm tới khoảng 4.700 người')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt' }))
    await vi.waitFor(() => expect(sentTexts().at(-1)).toContain('create_campaign_draft với tệp "narrow"'))

    const approve = within(await screen.findByRole('group', { name: 'Duyệt kế hoạch' }))
    fireEvent.click(approve.getByRole('button', { name: 'Duyệt' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Xem chương trình →' }))
    expect(await screen.findByText('Một số nhóm khách nhận voucher nhưng gần như không dùng')).toBeInTheDocument()
  })

  it('sends the owner-picked audience (relation, habit, near only) as a custom target', async () => {
    await sendSample()
    fireEvent.click(step(/Đối tượng khách hàng/))
    fireEvent.click(screen.getByRole('button', { name: /Tự chọn: chọn theo 6 tiêu chí/ }))
    const picker = within(screen.getByRole('group', { name: /Tự chọn: chọn theo 6 tiêu chí/ }))
    // the shop has no past customers in the data: only "never bought" can be picked
    expect(picker.getByRole('checkbox', { name: /Khách đang mua/ })).toBeDisabled()
    expect(picker.getByText(/Quán chưa có dữ liệu khách cũ/)).toBeInTheDocument()
    fireEvent.click(picker.getByRole('radio', { name: 'Chỉ người hay mua đồ ăn uống' }))
    fireEvent.click(picker.getByRole('checkbox', { name: /Chỉ người đang ở gần quán/ }))
    fireEvent.click(picker.getByRole('button', { name: 'Tính đối tượng này' }))
    await vi.waitFor(() => expect(sentTexts().at(-1)).toContain('custom_relations=["never"], custom_habit=same, custom_near_only=true'))
    expect(sentTexts().at(-1)).toContain('location="Hồ Chí Minh|Quận 1"')
  })
})

describe('Chương trình screen', () => {
  beforeEach(() => {
    serverState = { ...PLAN_STATE, draft: { ...DRAFT, status: 'approved' }, campaign: RUNNING }
  })

  it('shows suggestions and lets the human apply one', async () => {
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    await openCampaign()
    const sugs = (await screen.findByRole('heading', { name: 'Trợ lý đề xuất' })).closest('section')!
    expect(within(sugs).getByText(/Dồn voucher cho nhóm dùng nhiều hơn/)).toBeInTheDocument()
    expect(screen.getByText('Ngày 7/14')).toBeInTheDocument()
    expect(screen.getByText('Đang chạy')).toBeInTheDocument()
    expect(screen.getByText('525')).toBeInTheDocument()
    expect(screen.getByText('Kế hoạch đến ngày 7: 766 lượt')).toBeInTheDocument()

    fireEvent.click(within(sugs).getByRole('button', { name: 'Ngừng gửi cho nhóm dùng ít' }))
    await vi.waitFor(() => expect(calls('/campaign/actions')).toHaveLength(1))
    expect(JSON.parse(String(calls('/campaign/actions')[0][1]?.body))).toEqual({ action: 'narrow', day: 7, draft_id: 'DRAFT-1' })
    expect(await screen.findByText(/Đã áp dụng từ ngày 7: ngừng gửi cho nhóm dùng ít/)).toBeInTheDocument()
    const hist = screen.getByRole('heading', { name: 'Đã chỉnh' }).closest('section')!
    expect(within(hist).getByText(/Ngừng gửi cho nhóm dùng ít/)).toBeInTheDocument()
  })

  it('asks the agent to estimate a chat change, shows before / after, and applies it on click', async () => {
    reply = () => ({ ...serverState, estimate: ESTIMATE_7K })
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    await openCampaign()
    expect(screen.queryByRole('textbox', { name: 'Chỉnh chương trình' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Chat tiếp' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }))
    const input = await screen.findByRole('textbox', { name: 'Tin nhắn cho agent' })
    fireEvent.change(input, { target: { value: 'tăng mức giảm lên 7k' } })
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }))
    await vi.waitFor(() => expect(sentTexts().at(-1)).toBe('tăng mức giảm lên 7k'))
    await screen.findByText(/Mình đề xuất giảm 6.000đ/)
    await openCampaign()

    const est = within(await screen.findByLabelText('Ước tính chỉnh'))
    expect(est.getByText('Giảm 7.000đ, đơn từ 42.000đ')).toBeInTheDocument()
    expect(est.getByRole('rowheader', { name: 'Chi phí mỗi lượt dùng' })).toBeInTheDocument()
    fireEvent.click(est.getByRole('button', { name: 'Áp dụng' }))
    await vi.waitFor(() => expect(calls('/campaign/actions')).toHaveLength(1))
    expect(JSON.parse(String(calls('/campaign/actions')[0][1]?.body)).action).toBe('apply_estimate')
    await vi.waitFor(() => expect(screen.queryByLabelText('Ước tính chỉnh')).not.toBeInTheDocument())
  })

  it('lists running and finished campaigns, filters by status, and opens another conversation\'s campaign', async () => {
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: /^Chương trình/ }))
    const list = within(await screen.findByRole('list', { name: 'Danh sách chương trình' }))
    expect(list.getAllByRole('button')).toHaveLength(3)
    expect(list.getByRole('button', { name: /Tiệm bánh mì A/ })).toHaveTextContent('Giảm 6.000đ cho đơn từ 42.000đ')
    expect(list.getByRole('button', { name: /Quán trà Mây/ })).toHaveTextContent('2 lần chỉnh')
    expect(list.queryByRole('button', { name: /Quán bị từ chối/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Đã từ chối/ })).not.toBeInTheDocument()

    const tabs = within(screen.getByRole('tablist', { name: 'Lọc theo trạng thái' }))
    expect(tabs.getByRole('tab', { name: 'Đang chạy 1' })).toBeInTheDocument()
    fireEvent.click(tabs.getByRole('tab', { name: 'Đã kết thúc 1' }))
    expect(list.queryByRole('button', { name: /Tiệm bánh mì A/ })).not.toBeInTheDocument()
    fireEvent.click(tabs.getByRole('tab', { name: 'Tạm dừng 0' }))
    expect(screen.getByText('Không có mục nào tạm dừng.')).toBeInTheDocument()

    fireEvent.click(tabs.getByRole('tab', { name: 'Tất cả 3' }))
    fireEvent.click(within(screen.getByRole('list', { name: 'Danh sách chương trình' })).getByRole('button', { name: /Quán trà Mây/ }))
    await vi.waitFor(() => expect(localStorage.getItem('promo-advisor:conversation')).toBe('old9'))
    fireEvent.click(await screen.findByRole('button', { name: '← Tất cả chương trình' }))
    expect(await screen.findByRole('list', { name: 'Danh sách chương trình' })).toBeInTheDocument()
  })

  it('opens a draft in its own detail: plan in plain words, approve, or continue in the chat', async () => {
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: /^Chương trình/ }))
    const tabs = within(await screen.findByRole('tablist', { name: 'Lọc theo trạng thái' }))
    fireEvent.click(await tabs.findByRole('tab', { name: 'Chờ duyệt 1' }))
    const row = within(screen.getByRole('list', { name: 'Danh sách chương trình' })).getByRole('button', { name: /Tiệm cơm Gió/ })
    expect(row).toHaveTextContent('Bản nháp tạo')
    fireEvent.click(row)

    // the draft's own view, still on the Chương trình screen
    const detail = (await screen.findByRole('heading', { level: 2, name: 'Giảm 6.000đ cho đơn từ 42.000đ' })).closest('section')!
    expect(within(detail).getByText('Chờ duyệt')).toBeInTheDocument()
    expect(within(detail).getByText(/nhắm tới khoảng 69.100 người/)).toBeInTheDocument()
    expect(within(detail).getByText(/Nếu khách dùng nhiều hơn dự kiến/)).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /Mô tả quán/ })).not.toBeInTheDocument()

    // The sidebar Chat tab opens the conversation that made the draft.
    expect(within(detail).queryByRole('button', { name: 'Chat tiếp' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }))
    await vi.waitFor(() => expect(localStorage.getItem('promo-advisor:conversation')).toBe('old7'))
    expect(await screen.findByRole('separator')).toBeInTheDocument() // the chat | panel split is back
  })

  it('"Chỉnh kế hoạch (phiên mới)" opens a new conversation with the program on the right', async () => {
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: /^Chương trình/ }))
    const list = within(await screen.findByRole('list', { name: 'Danh sách chương trình' }))
    const row = list.getByRole('button', { name: /Tiệm cơm Gió/ })
    expect(row).toHaveTextContent('DRAFT-7') // the full program code
    fireEvent.click(row)
    const detail = (await screen.findByRole('heading', { level: 2, name: 'Giảm 6.000đ cho đơn từ 42.000đ' })).closest('section')!
    expect(within(detail).getByText('DRAFT-7')).toBeInTheDocument()
    fireEvent.click(within(detail).getByRole('button', { name: 'Chỉnh kế hoạch (phiên mới)' }))

    await vi.waitFor(() => expect(calls('/drafts/DRAFT-7/edit')).toHaveLength(1))
    await vi.waitFor(() => expect(localStorage.getItem('promo-advisor:conversation')).toBe('new1'))
    // the agent is told which program this conversation edits
    await vi.waitFor(() => expect(sentTexts().at(-1)).toMatch(/^\[UI\] Chỉnh kế hoạch từ chương trình DRAFT-7 \(chờ duyệt/))
    expect(await screen.findByText('Chỉnh kế hoạch DRAFT-7', { selector: '.msg.user p' })).toBeInTheDocument()
    // and the panel shows the program as it stands, with what it needs
    const card = (await screen.findByText('Chương trình gốc')).closest('section')!
    expect(within(card).getByText('DRAFT-7')).toBeInTheDocument()
    expect(await within(card).findByRole('group', { name: 'Duyệt chương trình gốc' })).toBeInTheDocument()
  })

  it('approving a draft from its detail opens the campaign it started', async () => {
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: /^Chương trình/ }))
    const tabs = within(await screen.findByRole('tablist', { name: 'Lọc theo trạng thái' }))
    fireEvent.click(await tabs.findByRole('tab', { name: 'Chờ duyệt 1' }))
    fireEvent.click(within(screen.getByRole('list', { name: 'Danh sách chương trình' })).getByRole('button', { name: /Tiệm cơm Gió/ }))
    const approve = within(await screen.findByRole('group', { name: 'Duyệt kế hoạch' }))
    fireEvent.click(approve.getByRole('button', { name: 'Duyệt' }))
    await vi.waitFor(() => expect(calls('/drafts/DRAFT-7/approve')).toHaveLength(1))
    expect(await screen.findByRole('heading', { name: 'Trợ lý đề xuất' })).toBeInTheDocument()
    expect(localStorage.getItem('promo-advisor:conversation')).toBe('old7')
    expect(calls('/conversations/old7/campaign?').at(-1)![0]).toContain('draft_id=DRAFT-7')
    expect(screen.queryByRole('button', { name: 'Chat tiếp' })).not.toBeInTheDocument()
  })

  it('explains how to start a campaign when none has run', async () => {
    serverState = PLAN_STATE
    noCampaigns = true
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: /^Chương trình/ }))
    expect(await screen.findByText(/Chưa có chương trình\. Bắt đầu từ mục Chat/)).toBeInTheDocument()
  })

  it('has a collapsible tab bar: Chat, Chương trình, then mode, config and logout at the bottom', async () => {
    const onLogout = vi.fn()
    render(<Workspace onLogout={onLogout} onSessionExpired={() => {}} />)
    const bar = within(await screen.findByRole('complementary', { name: 'Thanh bên' }))
    const nav = within(bar.getByRole('navigation', { name: 'Màn hình' }))
    expect(nav.getAllByRole('button').map((b) => b.textContent)).toEqual(['Chat', 'Chương trình (đang chạy)'])
    expect(nav.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-current', 'page')
    expect(bar.getByRole('link', { name: 'Cấu hình' })).toHaveAttribute('href', '/config')

    // collapsing keeps every item's name for screen readers, and is remembered
    fireEvent.click(bar.getByRole('button', { name: 'Thu gọn thanh bên' }))
    expect(screen.getByRole('complementary', { name: 'Thanh bên' })).toHaveClass('collapsed')
    expect(nav.getByRole('button', { name: 'Chương trình (đang chạy)' })).toBeInTheDocument()
    expect(localStorage.getItem('promo-advisor:sidebar-collapsed')).toBe('1')
    fireEvent.click(bar.getByRole('button', { name: 'Mở rộng thanh bên' }))

    fireEvent.click(bar.getByRole('button', { name: 'Chế độ hiển thị: Chủ quán' }))
    fireEvent.click(within(bar.getByRole('region', { name: 'Chế độ hiển thị' })).getByRole('radio', { name: 'Nội bộ' }))
    expect(bar.getByRole('button', { name: 'Chế độ hiển thị: Nội bộ' })).toBeInTheDocument()
    expect(bar.queryByRole('region', { name: 'Chế độ hiển thị' })).not.toBeInTheDocument()

    fireEvent.click(bar.getByRole('button', { name: 'Đăng xuất' }))
    expect(onLogout).toHaveBeenCalled()
  })
})

describe('Chat | panel splitter', () => {
  it('resizes the chat column with the keyboard and remembers it', async () => {
    render(<Workspace onLogout={() => {}} onSessionExpired={() => {}} />)
    const handle = await screen.findByRole('separator', { name: 'Kéo để đổi độ rộng khung chat' })
    expect(handle).toHaveAttribute('aria-valuenow', '42')
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true })
    expect(handle).toHaveAttribute('aria-valuenow', '54')
    expect(screen.getByRole('main')).toHaveStyle({ '--chat-w': '54%' })
    expect(localStorage.getItem('promo-advisor:chat-width')).toBe('54')
    for (let i = 0; i < 10; i++) fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true })
    expect(handle).toHaveAttribute('aria-valuenow', '70') // clamped
    fireEvent.keyDown(handle, { key: 'Home' })
    expect(handle).toHaveAttribute('aria-valuenow', '42')
    // the campaign screen has no chat, so no handle
    fireEvent.click(screen.getByRole('button', { name: /^Chương trình/ }))
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  })
})

describe('Cấu hình page', () => {
  const field = (over: { path: string; key: string } & Record<string, unknown>) => ({
    file: 'monitor.yaml',
    kind: 'number',
    changed: false,
    locked: false,
    help: '',
    ...over,
  })
  const CONFIG = {
    kit_version: 'v3.2',
    objectives: { winback: { label: 'Kéo khách cũ quay lại', eligibility: {} } },
    tabs: [
      { files: ['objectives/*.yaml'], fields: [field({ path: 'objectives/winback.yaml:voucher_rules.usage_limit_per_user', file: 'objectives/winback.yaml', key: 'voucher_rules.usage_limit_per_user', default: 1, value: 1 })] },
      { files: ['common.yaml'], fields: [field({ path: 'common.yaml:guardrails.min_stock', file: 'common.yaml', key: 'guardrails.min_stock', default: 50, value: 50 })] },
      { files: ['target.yaml'], fields: [field({ path: 'target.yaml:guardrails.min_pool', file: 'target.yaml', key: 'guardrails.min_pool', default: 1000, value: 1000 })] },
      {
        files: ['monitor.yaml'],
        fields: [
          field({ path: 'monitor.yaml:thresholds.pace_low', key: 'thresholds.pace_low', default: 0.85, value: 0.85, help: 'lượt dùng lũy kế < 85% kế hoạch pro-rata -> chậm' }),
          field({ path: 'monitor.yaml:automation.auto_pause', key: 'automation.auto_pause', kind: 'bool', default: false, value: false }),
        ],
      },
      { files: ['flow.yaml'], fields: [field({ path: 'flow.yaml:agent_can_approve', file: 'flow.yaml', key: 'agent_can_approve', kind: 'bool', default: false, value: false, locked: true })] },
    ],
    history: [],
  }

  it('edits rules tab by tab, saves only real changes, and keeps locked fields read-only', async () => {
    let saved: unknown = null
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/config') && init?.method === 'PUT') {
        saved = JSON.parse(String(init.body))
        const tabs = CONFIG.tabs.map((t) => ({
          ...t,
          fields: t.fields.map((f) => (f.path === 'monitor.yaml:thresholds.pace_low' ? { ...f, value: 0.8, changed: true } : f)),
        }))
        const history = [{ at: '2026-11-28T13:00:00+00:00', path: 'monitor.yaml:thresholds.pace_low', before: 0.85, after: 0.8, reset: false }]
        return Promise.resolve(json(200, { ...CONFIG, tabs, history, changed: history }))
      }
      return Promise.resolve(url.endsWith('/config') ? json(200, CONFIG) : json(200, CATALOG))
    })
    render(<ConfigPage onLogout={() => {}} onSessionExpired={() => {}} />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Cấu hình' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '← Về trang làm việc' })).toHaveAttribute('href', '/chat')

    // every tab renders (the old page crashed on "Đối tượng khách hàng")
    for (const name of ['Guardrail & ngân sách', 'Đối tượng khách hàng', 'Luồng & phân quyền', 'Lịch sử thay đổi', 'Theo dõi & tự động']) {
      fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }))
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument()
    }
    const pane = within(screen.getByRole('tabpanel'))
    expect(pane.getByText('lượt dùng lũy kế < 85% kế hoạch pro-rata -> chậm')).toBeInTheDocument()
    const save = pane.getByRole('button', { name: /^Lưu thay đổi/ })
    expect(save).toBeDisabled()

    const pace = pane.getByLabelText(/thresholds\.pace_low/)
    fireEvent.change(pace, { target: { value: '-1' } })
    expect(pane.getByText('Cần một số ≥ 0')).toBeInTheDocument()
    expect(save).toBeDisabled()
    fireEvent.change(pace, { target: { value: '0,8' } })
    expect(save).toHaveTextContent('Lưu thay đổi (1)')
    fireEvent.click(save)
    await vi.waitFor(() => expect(saved).toEqual({ changes: [{ path: 'monitor.yaml:thresholds.pace_low', value: 0.8 }] }))
    expect(await pane.findByText(/Đã lưu 1 mục/)).toBeInTheDocument()
    expect(pane.getByText(/Mặc định 0.85/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /^Luồng & phân quyền/ }))
    expect(within(screen.getByRole('tabpanel')).getByRole('switch', { name: /agent_can_approve/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('tab', { name: /^Lịch sử thay đổi/ }))
    expect(within(screen.getByRole('tabpanel')).getByText('monitor.yaml:thresholds.pace_low')).toBeInTheDocument()
  })

  it('lists the data tables with who reads them, and imports a CSV into one', async () => {
    const DATA = {
      source: 'postgres',
      tables: [
        { name: 'dim_merchant', rows: 400, columns: ['merchant_id'], loaded_at: '2026-11-28T08:00:00+00:00', source: 'kit', used_by: ['get_industry_benchmark', 'design_plan'] },
        { name: 'merchant_location', rows: 400, columns: ['merchant_id'], loaded_at: '2026-11-28T08:00:00+00:00', source: 'kit', used_by: ['suggest_target'] },
      ],
    }
    let imported: string | null = null
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/data/merchant_location/import')) {
        imported = String(init?.body)
        if (imported.startsWith('bad')) return Promise.resolve(json(422, { detail: 'cột của file không khớp bảng merchant_location: thiếu cột city' }))
        return Promise.resolve(json(200, { ...DATA, tables: [DATA.tables[0], { ...DATA.tables[1], rows: 1, source: 'import' }] }))
      }
      if (url.endsWith('/api/v1/data')) return Promise.resolve(json(200, DATA))
      return Promise.resolve(url.endsWith('/config') ? json(200, CONFIG) : json(200, CATALOG))
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { container } = render(<ConfigPage onLogout={() => {}} onSessionExpired={() => {}} />)
    fireEvent.click(await screen.findByRole('tab', { name: /^Dữ liệu/ }))
    const pane = within(screen.getByRole('tabpanel', { name: 'Dữ liệu' }))
    const menuButton = await pane.findByRole('button', { name: 'Thao tác bảng merchant_location' })
    expect(pane.getByText('suggest_target')).toBeInTheDocument()
    const openMenu = () => {
      fireEvent.click(pane.getByRole('button', { name: 'Thao tác bảng merchant_location' }))
      return within(screen.getByRole('menu', { name: 'Bảng merchant_location' }))
    }
    expect(menuButton).toHaveAttribute('aria-haspopup', 'menu')
    expect(openMenu().getByRole('menuitem', { name: 'Tải CSV' })).toHaveAttribute('href', '/api/v1/data/merchant_location/csv')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.click(openMenu().getByRole('menuitem', { name: 'Import CSV' }))
    fireEvent.change(input, { target: { files: [new File(['bad,header\n'], 'x.csv', { type: 'text/csv' })] } })
    expect(await pane.findByText(/thiếu cột city/)).toBeInTheDocument()

    fireEvent.click(openMenu().getByRole('menuitem', { name: 'Import CSV' }))
    fireEvent.change(input, { target: { files: [new File(['merchant_id,city,district,location_source\nM1,HN,Cầu Giấy,declared\n'], 'loc.csv', { type: 'text/csv' })] } })
    expect(await pane.findByText('✓ Đã import loc.csv vào merchant_location.')).toBeInTheDocument()
    expect(imported).toContain('M1,HN,Cầu Giấy')
    expect(openMenu().getByRole('menuitem', { name: 'Khôi phục từ kit' })).toBeInTheDocument()
    expect(confirm).toHaveBeenCalledTimes(2)
    confirm.mockRestore()
  })

})
