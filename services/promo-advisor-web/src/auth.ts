import { API_BASE_URL } from './config'

const AUTH_URL = `${API_BASE_URL}/api/v1/auth`

export type LoginResult = 'ok' | 'invalid' | 'error'

// true = logged in, false = not logged in. Throws on network/server errors so the caller can show them.
export async function checkSession(signal?: AbortSignal): Promise<boolean> {
  const res = await fetch(`${AUTH_URL}/session`, { credentials: 'same-origin', signal })
  if (res.ok) return true
  if (res.status === 401) return false
  throw new Error(`session check failed: ${res.status}`)
}

export async function login(password: string): Promise<LoginResult> {
  try {
    const res = await fetch(`${AUTH_URL}/login`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    })
    if (res.ok) return 'ok'
    return res.status === 401 ? 'invalid' : 'error'
  } catch {
    return 'error'
  }
}

export async function logout(): Promise<void> {
  await fetch(`${AUTH_URL}/logout`, { method: 'POST', credentials: 'same-origin' })
}

// "Ghi nhớ mật khẩu": opt-in, kept in this browser's localStorage so an expired session can sign in
// again without typing. Plain text on this device: only for the shared demo password.
const PASSWORD_KEY = 'promo-advisor:password'
// Set on "Đăng xuất" (per tab) so a reload after logging out does not sign back in.
const LOGGED_OUT_KEY = 'promo-advisor:logged-out'

function storage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return null // storage disabled (private mode, policy)
  }
}

export function rememberedPassword(): string | null {
  return storage('local')?.getItem(PASSWORD_KEY) ?? null
}

export function rememberPassword(password: string | null): void {
  const s = storage('local')
  if (!s) return
  if (password) s.setItem(PASSWORD_KEY, password)
  else s.removeItem(PASSWORD_KEY)
}

export function markLoggedOut(loggedOut: boolean): void {
  const s = storage('session')
  if (!s) return
  if (loggedOut) s.setItem(LOGGED_OUT_KEY, '1')
  else s.removeItem(LOGGED_OUT_KEY)
}

// Signs in with the remembered password when there is one and the user did not just log out.
// A rejected password is forgotten (it was changed on the server).
export async function autoLogin(): Promise<boolean> {
  const password = rememberedPassword()
  if (!password || storage('session')?.getItem(LOGGED_OUT_KEY)) return false
  const result = await login(password)
  if (result === 'invalid') rememberPassword(null)
  return result === 'ok'
}
