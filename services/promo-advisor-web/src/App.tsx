import { useEffect, useState } from 'react'
import { checkSession, logout } from './auth'
import Login from './Login'
import Workspace from './Workspace'

type AuthState = 'checking' | 'anonymous' | 'authenticated' | 'error'

function App() {
  const [auth, setAuth] = useState<AuthState>('checking')

  useEffect(() => {
    const controller = new AbortController()
    checkSession(controller.signal)
      .then((ok) => setAuth(ok ? 'authenticated' : 'anonymous'))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.error(err)
          setAuth('error')
        }
      })
    return () => controller.abort()
  }, [])

  async function handleLogout() {
    try {
      await logout()
    } finally {
      setAuth('anonymous')
    }
  }

  if (auth === 'checking') {
    return (
      <main className="center">
        <p className="muted" role="status">
          Đang kiểm tra đăng nhập…
        </p>
      </main>
    )
  }

  if (auth === 'error') {
    return (
      <main className="center">
        <p className="error" role="alert">
          Không kết nối được máy chủ. Tải lại trang để thử lại.
        </p>
      </main>
    )
  }

  if (auth === 'anonymous') {
    return <Login onSuccess={() => setAuth('authenticated')} />
  }

  return <Workspace onLogout={handleLogout} onSessionExpired={() => setAuth('anonymous')} />
}

export default App
