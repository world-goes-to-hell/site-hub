import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { fadeAway } from '../motion'

export interface PopupItem {
  readonly key: string
  readonly label: string
  /** null이면 고를 수 없다. */
  readonly run: (() => void) | null
  /** 되돌릴 수 없는 동작. */
  readonly danger?: boolean
}

export interface PopupPosition {
  readonly x: number
  readonly y: number
}

interface PopupMenuProps {
  readonly label: string
  readonly position: PopupPosition
  readonly items: readonly PopupItem[]
  onClose(): void
}

const MARGIN = 8

function enabledItems(menu: HTMLElement): HTMLButtonElement[] {
  return [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
}

function targetIndex(key: string, current: number, count: number): number | null {
  if (key === 'ArrowDown') return (current + 1) % count
  if (key === 'ArrowUp') return (current - 1 + count) % count
  if (key === 'Home') return 0
  return key === 'End' ? count - 1 : null
}

function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const items = enabledItems(event.currentTarget)
  const current = items.findIndex((item) => item === document.activeElement)
  const next = targetIndex(event.key, current, items.length)
  if (next === null) return
  event.preventDefault()
  items[next].focus()
}

/** 창 안에 놓고 첫 항목에 초점을 둔다. 닫으면 메뉴를 연 버튼으로 돌아간다. */
function useMenuPlacement({ x, y }: PopupPosition) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    const opener = document.activeElement
    menu.style.left = `${Math.max(MARGIN, Math.min(x, innerWidth - menu.offsetWidth - MARGIN))}px`
    menu.style.top = `${Math.max(MARGIN, Math.min(y, innerHeight - menu.offsetHeight - MARGIN))}px`
    enabledItems(menu)[0]?.focus()
    return () => {
      fadeAway(menu, false)
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [x, y])
  return ref
}

/** 화면 위에 뜨는 메뉴. 화살표로 고르고 Esc, Tab, 바깥 클릭으로 닫는다. */
export function PopupMenu({ label, position, items, onClose }: PopupMenuProps) {
  const ref = useMenuPlacement(position)
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' && event.key !== 'Tab') return moveFocus(event)
    event.preventDefault()
    onClose()
  }
  return (
    <div className="menu-layer" onPointerDown={onClose} onContextMenu={(e) => e.preventDefault()}>
      <div
        ref={ref}
        className="menu"
        role="menu"
        aria-label={label}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {items.map(({ key, label: text, run, danger }) => (
          <button
            key={key}
            type="button"
            role="menuitem"
            className={danger ? 'danger' : undefined}
            disabled={run === null}
            onClick={run ?? undefined}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}
