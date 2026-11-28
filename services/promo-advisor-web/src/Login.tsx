import { useState, type FormEvent } from 'react'
import { login, markLoggedOut, rememberPassword, rememberedPassword } from './auth'
import Link from './Link'
import { ROUTES } from './router'

const MESSAGES = {
  invalid: 'Mật khẩu không đúng.',
  error: 'Không kết nối được máy chủ. Thử lại sau.',
} as const

type Props = { onSuccess: () => void }

function Login({ onSuccess }: Props) {
  const [password, setPassword] = useState(() => rememberedPassword() ?? '')
  const [remember, setRemember] = useState(() => rememberedPassword() != null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    setError(null)
    const result = await login(password)
    setSubmitting(false)
    if (result === 'ok') {
      rememberPassword(remember ? password : null)
      markLoggedOut(false)
      onSuccess()
      return
    }
    setError(MESSAGES[result])
    if (result === 'invalid') rememberPassword(null)
    setPassword('')
  }

  return (
    <div className="auth-page">
      <header className="l-nav">
        <div className="l-wrap l-nav-row">
          <Link to={ROUTES.home} className="wordmark" aria-label="Promo Advisor, trang chủ">
            <span className="wordmark-mark" aria-hidden="true">
              P
            </span>
            Promo Advisor
          </Link>
        </div>
      </header>
    <main className="login">
      <form className="login-card" onSubmit={handleSubmit} aria-labelledby="login-title">
        <h1 id="login-title">Đăng nhập</h1>
        <p className="muted">Mật khẩu dùng chung của đội. Đăng nhập xong bạn vào thẳng phiên chat.</p>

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

        <label className="remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Ghi nhớ mật khẩu trên máy này
        </label>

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
    </div>
  )
}

export default Login
