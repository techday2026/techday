import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'

type Route = (url: string, init?: RequestInit) => Response

function mockFetch(route: Route) {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(route(String(input), init)),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('App login', () => {
  it('shows the login form when there is no session', async () => {
    mockFetch(() => json(401))
    render(<App />)
    expect(await screen.findByLabelText('Mật khẩu')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Đăng nhập' })).toBeDisabled()
  })

  it('logs in with the right password and can log out', async () => {
    const fetchMock = mockFetch((url) => {
      if (url.endsWith('/session')) return json(401)
      if (url.endsWith('/login')) return json(200, { authenticated: true })
      return new Response(null, { status: 204 })
    })
    render(<App />)

    fireEvent.change(await screen.findByLabelText('Mật khẩu'), { target: { value: 'secret' } })
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }))

    expect(await screen.findByRole('button', { name: 'Đăng xuất' })).toBeInTheDocument()
    expect(screen.getByText('Dữ liệu mô phỏng')).toBeInTheDocument()
    const loginCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/login'))
    expect(loginCall?.[1]?.body).toBe(JSON.stringify({ password: 'secret' }))

    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }))
    expect(await screen.findByLabelText('Mật khẩu')).toBeInTheDocument()
  })

  it('shows an error for a wrong password', async () => {
    mockFetch(() => json(401))
    render(<App />)

    fireEvent.change(await screen.findByLabelText('Mật khẩu'), { target: { value: 'nope' } })
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Mật khẩu không đúng.')
  })

  it('skips the form when already logged in', async () => {
    mockFetch(() => json(200, { authenticated: true }))
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Đăng xuất' })).toBeInTheDocument()
  })
})
