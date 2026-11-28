// Drag handle between the chat and the right panel. The chat width is a percentage of the split,
// kept in localStorage; arrow keys move it, Home/double-click restore the default.
import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { CHAT_WIDTH_DEFAULT, MAX, MIN, clampWidth } from './chatWidth'

type Props = { value: number; onChange: (pct: number) => void }

export default function Splitter({ value, onChange }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    const split = ref.current?.parentElement
    if (!split || e.button !== 0) return
    e.preventDefault()
    const rect = split.getBoundingClientRect()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    document.body.classList.add('resizing')
    const move = (ev: globalThis.PointerEvent) => onChange(clampWidth(((ev.clientX - rect.left) / rect.width) * 100))
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      document.body.classList.remove('resizing')
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 10 : 2
    if (e.key === 'ArrowLeft') onChange(clampWidth(value - step))
    else if (e.key === 'ArrowRight') onChange(clampWidth(value + step))
    else if (e.key === 'Home') onChange(CHAT_WIDTH_DEFAULT)
    else return
    e.preventDefault()
  }

  return (
    <div
      ref={ref}
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label="Kéo để đổi độ rộng khung chat"
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={Math.round(value)}
      tabIndex={0}
      title="Kéo để đổi độ rộng · nhấp đúp để về mặc định"
      onPointerDown={onPointerDown}
      onDoubleClick={() => onChange(CHAT_WIDTH_DEFAULT)}
      onKeyDown={onKeyDown}
    />
  )
}
