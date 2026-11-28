import { useState, type FormEvent } from 'react'
import { login } from './auth'

const MESSAGES = {
  invalid: 'Mật khẩu không đúng.',
  error: 'Không kết nối được máy chủ. Thử lại sau.',
} as const

type Props = { onSuccess: () => void }

function Login({ onSuccess }: Props) {
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    setError(null)
    const result = await login(password)
    setSubmitting(false)
    if (result === 'ok') {
      onSuccess()
      return
    }
    setError(MESSAGES[result])
    setPassword('')
  }

  return (
    <main className="login">
      <form className="login-card" onSubmit={handleSubmit} aria-labelledby="login-title">
        <h1 id="login-title">Promo Advisor</h1>
        <p className="muted">Đăng nhập để thiết kế voucher cùng agent.</p>

        <label htmlFor="password">Mật khẩu</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'login-error' : undefined}
        />

        {error && (
          <p id="login-error" className="error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="primary" disabled={submitting || password === ''}>
          {submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </button>
      </form>
    </main>
  )
}

export default Login
