// Left tab bar of the workspace, collapsible to icons: ① Chat (plan), ② Chương trình; at the bottom the
// view mode (Chủ quán / Nội bộ), the internal config page and logout.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from './Link'
import { ROUTES } from './router'

export type Screen = 'plan' | 'campaign'

type Props = {
  screen: Screen
  onScreen: (s: Screen) => void
  campaignRunning: boolean
  internal: boolean
  onMode: (internal: boolean) => void
  labels: { merchant: string; internal: string; config: string; campaign: string }
  onLogout: () => void
}

const COLLAPSED_KEY = 'promo-advisor:sidebar-collapsed'

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

const Icon = ({ children }: { children: ReactNode }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
)

const ICONS = {
  chat: (
    <Icon>
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12Z" />
    </Icon>
  ),
  campaign: (
    <Icon>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </Icon>
  ),
  mode: (
    <Icon>
      <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
    </Icon>
  ),
  config: (
    <Icon>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </Icon>
  ),
  logout: (
    <Icon>
      <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11" />
    </Icon>
  ),
  collapse: (
    <Icon>
      <path d="M15 18l-6-6 6-6" />
    </Icon>
  ),
}

function ModeMenu({ internal, onMode, labels, collapsed }: Pick<Props, 'internal' | 'onMode' | 'labels'> & { collapsed: boolean }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const current = internal ? labels.internal : labels.merchant
  return (
    <div className="side-mode" ref={rootRef}>
      <button
        type="button"
        className={`side-item ${internal ? 'internal' : ''}`}
        aria-label={`Chế độ hiển thị: ${current}`}
        aria-expanded={open}
        aria-controls="mode-pop"
        title={collapsed ? `Chế độ: ${current}` : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {ICONS.mode}
        <span className="side-label">
          <span className="side-prefix">Chế độ: </span>
          <b>{current}</b>
        </span>
      </button>
      {open && (
        <div className="mode-pop" id="mode-pop" role="region" aria-label="Chế độ hiển thị">
          <fieldset>
            <legend>Hiển thị cho</legend>
            {([false, true] as const).map((value) => {
              const label = value ? labels.internal : labels.merchant
              return (
                <label key={label} className={`mode-option ${internal === value ? 'on' : ''}`}>
                  <input
                    type="radio"
                    name="view-mode"
                    checked={internal === value}
                    onChange={() => {
                      onMode(value)
                      setOpen(false)
                    }}
                  />
                  <span>{label}</span>
                </label>
              )
            })}
          </fieldset>
        </div>
      )}
    </div>
  )
}

export default function Sidebar(props: Props) {
  const { screen, onScreen, campaignRunning, labels, onLogout } = props
  const [collapsed, setCollapsed] = useState(readCollapsed)

  function toggle() {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1')
      } catch {
        // storage disabled: the choice lasts for this page only
      }
      return !c
    })
  }

  const items: [Screen, string, ReactNode][] = [
    ['plan', 'Chat', ICONS.chat],
    ['campaign', labels.campaign, ICONS.campaign],
  ]
  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="Thanh bên">
      <div className="side-head">
        <Link to={ROUTES.home} className="side-brand" aria-label="Promo Advisor, trang chủ" title={collapsed ? 'Promo Advisor' : undefined}>
          <span className="logo" aria-hidden="true">
            P
          </span>
          <span className="side-label">
            <strong>Promo Advisor</strong>
          </span>
        </Link>
        <button
          type="button"
          className="side-toggle"
          aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Mở rộng' : 'Thu gọn'}
          onClick={toggle}
        >
          {ICONS.collapse}
        </button>
      </div>

      <nav className="side-nav" aria-label="Màn hình">
        {items.map(([k, label, icon]) => (
          <button
            key={k}
            type="button"
            className={`side-item ${screen === k ? 'on' : ''}`}
            aria-current={screen === k ? 'page' : undefined}
            title={collapsed ? label : undefined}
            onClick={() => onScreen(k)}
          >
            {icon}
            <span className="side-label">{label}</span>
            {k === 'campaign' && campaignRunning && (
              <>
                <span className="dot" aria-hidden="true" />{' '}
                <span className="visually-hidden">(đang chạy)</span>
              </>
            )}
          </button>
        ))}
      </nav>

      <div className="side-foot">
        <ModeMenu internal={props.internal} onMode={props.onMode} labels={labels} collapsed={collapsed} />
        <Link to={ROUTES.config} className="side-item" title={collapsed ? labels.config : undefined}>
          {ICONS.config}
          <span className="side-label">{labels.config}</span>
        </Link>
        <button type="button" className="side-item" title={collapsed ? 'Đăng xuất' : undefined} onClick={onLogout}>
          {ICONS.logout}
          <span className="side-label">Đăng xuất</span>
        </button>
      </div>
    </aside>
  )
}
