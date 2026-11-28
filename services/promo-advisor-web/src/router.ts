// History API routes; nginx and Vite serve index.html for direct links too.
import { useSyncExternalStore } from 'react'

export const ROUTES = { home: '/', login: '/login', chat: '/chat', campaigns: '/campaigns', config: '/config' } as const

export const campaignPath = (draftId: string) => `${ROUTES.campaigns}/${encodeURIComponent(draftId)}`
export const campaignIdFromPath = (path: string): string | null => /^\/campaigns\/(DRAFT-[A-Za-z0-9-]+)\/?$/.exec(path)?.[1] ?? null
export const isCampaignPath = (path: string) => path === ROUTES.campaigns || campaignIdFromPath(path) !== null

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
