import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from './App'
import { CATALOG, PLAN_STATE } from './test/fixtures'
import { CAMPAIGN_DAY7 } from './test/campaign'

const ID = 'DRAFT-12345678'
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
let authenticated: boolean
let ended: boolean
let requests: ReturnType<typeof vi.fn>

beforeEach(() => {
  window.history.replaceState(null, '', '/campaigns')
  authenticated = true
  ended = false
  requests = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/auth/session')) return Promise.resolve(json(authenticated ? 200 : 401))
    if (url.endsWith('/auth/login')) { authenticated = true; return Promise.resolve(json(200)) }
    if (!authenticated) return Promise.resolve(json(401))
    if (url.endsWith('/messages')) return Promise.resolve(new Response(
      `${JSON.stringify({ type: 'text', text: 'Tổng kết chương trình đã sẵn sàng.' })}\n${JSON.stringify({ type: 'done' })}\n`,
      { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } },
    ))
    if (url.endsWith('/catalog')) return Promise.resolve(json(200, CATALOG))
    if (url.endsWith('/data')) return Promise.resolve(json(200, { tables: [] }))
    if (url.endsWith(`/drafts/${ID}`)) return Promise.resolve(json(200, { draft_id: ID, conversation_id: 'correct-conversation', status: 'approved', payload: {} }))
    if (url.endsWith('/conversations') && init?.method === 'POST') return Promise.resolve(json(201, { id: 'empty', state: PLAN_STATE }))
    if (url.endsWith('/conversations/correct-conversation')) return Promise.resolve(json(200, { id: 'correct-conversation', state: { ...PLAN_STATE, campaign: { ...CAMPAIGN_DAY7.campaign, draft_id: ID } } }))
    if (url.includes('/conversations/correct-conversation/campaign?')) return Promise.resolve(json(200, { ...CAMPAIGN_DAY7, campaign: { ...CAMPAIGN_DAY7.campaign, draft_id: ID, status: ended ? 'ended' : 'running' } }))
    if (url.endsWith('/campaigns')) return Promise.resolve(json(200, [{
      conversation_id: 'correct-conversation', title: 'Tiệm bánh mì A', merchant_name: 'Tiệm bánh mì A', draft_id: ID,
      kind: 'campaign', status: 'running', available: true, primary: PLAN_STATE.plan!.primary,
      budget_vnd: 10_000_000, days: 14, started_at: '2026-11-28T08:00:00Z', applied_count: 0,
    }]))
    return Promise.resolve(json(404))
  })
  vi.stubGlobal('fetch', requests)
  vi.stubGlobal('scrollTo', vi.fn())
})

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear() })

it('opens a direct campaign URL without creating an unrelated conversation', async () => {
  window.history.replaceState(null, '', `/campaigns/${ID}`)
  render(<App />)
  expect(await screen.findByRole('heading', { name: 'Lượt dùng theo ngày' })).toBeInTheDocument()
  expect(screen.getByText(ID)).toBeInTheDocument()
  expect(screen.queryByRole('toolbar', { name: 'Phiên làm việc' })).not.toBeInTheDocument()
  expect(requests.mock.calls.some(([url, init]) => String(url).endsWith('/conversations') && init?.method === 'POST')).toBe(false)
  expect(localStorage.getItem('promo-advisor:conversation')).toBe('correct-conversation')
  expect(screen.queryByRole('button', { name: 'Chat tiếp' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }))
  expect(window.location.pathname).toBe('/chat')
  expect(await screen.findByRole('textbox', { name: 'Tin nhắn cho agent' })).toBeInTheDocument()
  expect(screen.getByRole('toolbar', { name: 'Phiên làm việc' })).toBeInTheDocument()
})

it('changes the URL from list to detail and handles browser back and forward', async () => {
  render(<App />)
  const list = within(await screen.findByRole('list', { name: 'Danh sách chương trình' }))
  expect(screen.queryByRole('toolbar', { name: 'Phiên làm việc' })).not.toBeInTheDocument()
  fireEvent.click(list.getByRole('button', { name: /Tiệm bánh mì A/ }))
  expect(window.location.pathname).toBe(`/campaigns/${ID}`)
  await screen.findByRole('heading', { name: 'Lượt dùng theo ngày' })
  window.history.back()
  await vi.waitFor(() => expect(window.location.pathname).toBe('/campaigns'))
  expect(await screen.findByRole('list', { name: 'Danh sách chương trình' })).toBeInTheDocument()
  window.history.forward()
  await vi.waitFor(() => expect(window.location.pathname).toBe(`/campaigns/${ID}`))
  expect(await screen.findByRole('heading', { name: 'Lượt dùng theo ngày' })).toBeInTheDocument()
})

it('returns to the campaign after login and shows a missing-program error for an invalid ID', async () => {
  authenticated = false
  window.history.replaceState(null, '', `/campaigns/${ID}`)
  render(<App />)
  fireEvent.change(await screen.findByLabelText('Mật khẩu', { exact: true }), { target: { value: 'test-password' } })
  fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }))
  expect(await screen.findByRole('heading', { name: 'Lượt dùng theo ngày' })).toBeInTheDocument()
  expect(window.location.pathname).toBe(`/campaigns/${ID}`)
  cleanup()
  window.history.replaceState(null, '', '/campaigns/DRAFT-UNKNOWN')
  render(<App />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy chương trình này.')
  expect(window.location.pathname).toBe('/campaigns/DRAFT-UNKNOWN')
})

it('filters programs by their code and supports keyboard status selection', async () => {
  render(<App />)
  await screen.findByRole('list', { name: 'Danh sách chương trình' })
  const search = screen.getByRole('searchbox', { name: 'Tìm chương trình' })
  fireEvent.change(search, { target: { value: 'no-such-campaign' } })
  expect(screen.getByText(/Không tìm thấy chương trình phù hợp/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Xoá tìm kiếm' }))
  fireEvent.change(search, { target: { value: ID } })
  expect(screen.getByRole('list', { name: 'Danh sách chương trình' })).toHaveTextContent(ID)
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Tất cả 1' }), { key: 'ArrowRight' })
  expect(screen.getByRole('tab', { name: 'Chờ duyệt 0' })).toHaveAttribute('aria-selected', 'true')
})

it('sends the ended campaign summary after returning to Chat without aborting it', async () => {
  ended = true
  window.history.replaceState(null, '', `/campaigns/${ID}`)
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Lên kế hoạch mới từ chương trình này' }))
  expect(await screen.findByText('Tổng kết chương trình đã sẵn sàng.')).toBeInTheDocument()
  expect(window.location.pathname).toBe('/chat')
  const sent = requests.mock.calls.filter(([url]) => String(url).endsWith('/messages'))
  expect(sent).toHaveLength(1)
  expect(sent[0][1]?.signal?.aborted).toBe(false)
})
