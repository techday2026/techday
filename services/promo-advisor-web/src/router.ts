// Four routes (/, /login, /chat, /config) on the History API; nginx and Vite serve index.html for any path.
import { useSyncExternalStore } from 'react'

export const ROUTES = { home: '/', login: '/login', chat: '/chat', config: '/config' } as const

const listeners = new Set<() => void>()

function subscribe(cb: () => void) {
  listeners.add(cb)
  window.addEventListener('popstate', cb)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('popstate', cb)
  }
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname)
}

export function navigate(path: string, { replace = false } = {}): void {
  if (path === window.location.pathname) return
  window.history[replace ? 'replaceState' : 'pushState'](null, '', path)
  listeners.forEach((l) => l())
  window.scrollTo?.(0, 0)
}
