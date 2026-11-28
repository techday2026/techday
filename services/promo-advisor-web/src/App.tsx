import { useEffect, useRef, useState } from 'react'
import { autoLogin, checkSession, logout, markLoggedOut } from './auth'
import ConfigPage from './ConfigScreen'
import Landing from './Landing'
import './landing.css'
import Login from './Login'
import { ROUTES, isCampaignPath, navigate, usePath } from './router'
import Workspace from './Workspace'

type AuthState = 'checking' | 'anonymous' | 'authenticated' | 'error'

function Status({ children, error = false }: { children: string; error?: boolean }) {
  return (
    <main className="center">
      <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>
        {children}
      </p>
    </main>
  )
}

function App() {
  const [auth, setAuth] = useState<AuthState>('checking')
  const path = usePath()
  const returnPath = useRef<string>(ROUTES.chat)

  useEffect(() => {
    const controller = new AbortController()
    checkSession(controller.signal)
      .then(async (ok) => {
        if (controller.signal.aborted) return
        const authed = ok || (await autoLogin())
        if (!controller.signal.aborted) setAuth(authed ? 'authenticated' : 'anonymous')
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.error(err)
          setAuth('error')
        }
      })
    return () => controller.abort()
  }, [])

  // Route guards: /chat and /config need a session, /login is skipped with one, unknown paths go home.
  useEffect(() => {
    const known = Object.values(ROUTES) as string[]
    if (!known.includes(path) && !isCampaignPath(path)) navigate(ROUTES.home, { replace: true })
    else if ((path === ROUTES.chat || path === ROUTES.config || isCampaignPath(path)) && auth === 'anonymous') {
      returnPath.current = path
      navigate(ROUTES.login, { replace: true })
    }
    else if (path === ROUTES.login && auth === 'authenticated') navigate(returnPath.current, { replace: true })
  }, [path, auth])

  async function handleLogout() {
    markLoggedOut(true)
    try {
      await logout()
    } finally {
      setAuth('anonymous')
      navigate(ROUTES.login)
    }
  }

  if (path === ROUTES.home) return <Landing authenticated={auth === 'authenticated'} />

  if (auth === 'checking') return <Status>Đang kiểm tra đăng nhập…</Status>
  if (auth === 'error') return <Status error>Không kết nối được máy chủ. Tải lại trang để thử lại.</Status>

  if ((path === ROUTES.chat || isCampaignPath(path)) && auth === 'authenticated') {
    return <Workspace onLogout={handleLogout} onSessionExpired={() => setAuth('anonymous')} />
  }
  if (path === ROUTES.config && auth === 'authenticated') {
    return <ConfigPage onLogout={handleLogout} onSessionExpired={() => setAuth('anonymous')} />
  }
  if (path === ROUTES.login && auth === 'anonymous') {
    return (
      <Login
        onSuccess={() => {
          setAuth('authenticated')
          navigate(returnPath.current)
        }}
      />
    )
  }
  return <Status>Đang chuyển trang…</Status>
}

export default App
