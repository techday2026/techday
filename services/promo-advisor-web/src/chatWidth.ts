// Chat column width (percent of the split), remembered between visits.
export const CHAT_WIDTH_KEY = 'promo-advisor:chat-width'
export const CHAT_WIDTH_DEFAULT = 42
export const MIN = 25
export const MAX = 70

export const clampWidth = (pct: number) => Math.min(MAX, Math.max(MIN, Math.round(pct * 10) / 10))

export function readChatWidth(): number {
  try {
    const v = Number(localStorage.getItem(CHAT_WIDTH_KEY))
    return v ? clampWidth(v) : CHAT_WIDTH_DEFAULT
  } catch {
    return CHAT_WIDTH_DEFAULT
  }
}

export function saveChatWidth(pct: number): void {
  try {
    localStorage.setItem(CHAT_WIDTH_KEY, String(pct))
  } catch {
    // storage disabled: the width lasts for this page only
  }
}
