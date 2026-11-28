import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { EMPTY_STATE } from './types'

type Route = (url: string, init?: RequestInit) => Response

function mockFetch(route: Route) {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => Promise.resolve(route(String(input), init)))
  vi.stubGlobal('fetch', fn)
  return fn
}

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// Session missing until /login succeeds; the workspace endpoints answer once logged in.
function server() {
  let loggedIn = false
  return mockFetch((url, init) => {
    if (url.endsWith('/session')) return json(loggedIn ? 200 : 401)
    if (url.endsWith('/login')) {
      const ok = JSON.parse(String(init?.body)).password === 'secret'
      loggedIn ||= ok
      return json(ok ? 200 : 401)
    }
    if (url.endsWith('/logout')) {
      loggedIn = false
      return new Response(null, { status: 204 })
    }
    if (!loggedIn) return json(401)
    if (url.endsWith('/conversations') && init?.method === 'POST') return json(201, { id: 'c1', state: EMPTY_STATE })
    return json(404)
  })
}

const go = (path: string) => window.history.replaceState(null, '', path)

beforeEach(() => go('/'))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
})

describe('routes', () => {
  it('lands on the landing page and goes /login then /chat', async () => {
    server()
    render(<App />)
    expect(screen.getByRole('heading', { level: 1, name: /Trợ lý thiết kế voucher/ })).toBeInTheDocument()

    fireEvent.click(within(screen.getByRole('banner')).getByRole('link', { name: 'Đăng nhập' }))
    expect(window.location.pathname).toBe('/login')
    fireEvent.change(await screen.findByLabelText('Mật khẩu', { exact: true }), { target: { value: 'secret' } })
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }))

    expect(await screen.findByRole('button', { name: 'Đăng xuất' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/chat')

    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }))
    expect(await screen.findByLabelText('Mật khẩu', { exact: true })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
  })

  it('sends /chat to /login without a session, and unknown paths home', async () => {
    server()
    go('/chat')
    render(<App />)
    expect(await screen.findByLabelText('Mật khẩu', { exact: true })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/login')
    cleanup()

    go('/khong-co')
    render(<App />)
    await vi.waitFor(() => expect(window.location.pathname).toBe('/'))
  })

  it('shows "Vào chat" on the landing page and skips /login when logged in', async () => {
    mockFetch((url, init) => {
      if (url.endsWith('/session')) return json(200, { authenticated: true })
      if (url.endsWith('/conversations') && init?.method === 'POST') return json(201, { id: 'c1', state: EMPTY_STATE })
      return json(404)
    })
    render(<App />)
    expect(await screen.findByRole('link', { name: 'Vào chat' })).toHaveAttribute('href', '/chat')
    cleanup()
    go('/login')
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Đăng xuất' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/chat')
  })
})

describe('login', () => {
  beforeEach(() => go('/login'))

  it('shows an error for a wrong password', async () => {
    server()
    render(<App />)
    fireEvent.change(await screen.findByLabelText('Mật khẩu', { exact: true }), { target: { value: 'nope' } })
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Mật khẩu không đúng.')
  })

  it('remembers the password when asked and signs in with it next time', async () => {
    server()
    const first = render(<App />)
    fireEvent.change(await screen.findByLabelText('Mật khẩu', { exact: true }), { target: { value: 'secret' } })
    fireEvent.click(screen.getByLabelText('Ghi nhớ mật khẩu trên máy này'))
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }))
    await screen.findByRole('button', { name: 'Đăng xuất' })
    expect(localStorage.getItem('promo-advisor:password')).toBe('secret')
    first.unmount()

    // a later visit whose session expired signs in without the form
    server()
    go('/chat')
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Đăng xuất' })).toBeInTheDocument()

    // after "Đăng xuất" a reload shows the form, prefilled and ticked
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }))
    await screen.findByLabelText('Mật khẩu', { exact: true })
    cleanup()
    render(<App />)
    expect(await screen.findByLabelText('Mật khẩu', { exact: true })).toHaveValue('secret')
    expect(screen.getByLabelText('Ghi nhớ mật khẩu trên máy này')).toBeChecked()
  })

  it('does not store the password unless asked, and forgets a rejected one', async () => {
    localStorage.setItem('promo-advisor:password', 'old')
    server()
    render(<App />)
    expect(await screen.findByLabelText('Mật khẩu', { exact: true })).toBeInTheDocument()
    expect(localStorage.getItem('promo-advisor:password')).toBeNull()
  })
})
