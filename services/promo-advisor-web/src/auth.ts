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
