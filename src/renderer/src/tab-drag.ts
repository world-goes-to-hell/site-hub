import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { TAB_BAR_HEIGHT, WINDOW_BUTTONS_WIDTH } from '../../shared/tab-bar'

/** 누르다 조금 움직인 것은 끌기로 보지 않는다. */
const START_PX = 5
/** 탭 줄 밖으로 이만큼 나가야 떼어 낸다. */
const LEAVE_PX = 24

/** 놓을 자리. before가 null이면 맨 끝이다. */
interface Mark {
  readonly before: string | null
}

export interface TabDrag {
  readonly bar: RefObject<HTMLElement | null>
  readonly draggedId: string | null
  /** 다른 창을 끌고 와 놓을 자리. */
  readonly mark: Mark | null
  onPointerDown(tabId: string, event: PointerEvent<HTMLElement>): void
}

const idOf = (tab: Element): string => tab.getAttribute('data-tab-id') ?? ''

function tabsIn(bar: HTMLElement | null): readonly Element[] {
  return bar ? [...bar.querySelectorAll('[data-tab-id]')] : []
}

/** x에 놓으면 어느 탭의 앞인지. 끄는 탭은 빼고 센다. */
function beforeAt(bar: HTMLElement | null, x: number, draggedId: string): string | null {
  const next = tabsIn(bar).find((tab) => {
    const { left, width } = tab.getBoundingClientRect()
    return idOf(tab) !== draggedId && x < left + width / 2
  })
  return next ? idOf(next) : null
}

function isPlaced(bar: HTMLElement | null, id: string, before: string | null): boolean {
  const ids = tabsIn(bar).map(idOf)
  const at = ids.indexOf(id)
  return at >= 0 && (ids[at + 1] ?? null) === before
}

function isOutside({ clientX: x, clientY: y }: globalThis.PointerEvent, slack: number): boolean {
  const right = window.innerWidth - WINDOW_BUTTONS_WIDTH
  return x < -slack || x > right + slack || y < -slack || y > TAB_BAR_HEIGHT + slack
}

/** 탭을 끌어 순서를 바꾸고, 탭 줄 밖으로 끌면 새 창으로 떼어 낸다. 다른 창을 끌고 오면 놓을 자리를 알려 준다. */
export function useTabDrag(): TabDrag {
  const bar = useRef<HTMLElement>(null)
  const stop = useRef<(() => void) | null>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [mark, setMark] = useState<Mark | null>(null)

  useEffect(() => () => stop.current?.(), [])
  useEffect(
    () =>
      window.hub.onTabDrop((drop) => {
        if (!drop) return setMark(null)
        const before = beforeAt(bar.current, drop.x, drop.id)
        if (!drop.dropped) return setMark({ before })
        setMark(null)
        void window.hub.placeTab(drop.id, before)
        void window.hub.dragTab(drop.id, 'drop')
      }),
    []
  )

  const onPointerDown = (id: string, down: PointerEvent<HTMLElement>): void => {
    if (down.button !== 0) return
    stop.current?.()
    const listening = new AbortController()
    let phase: 'pressed' | 'bar' | 'torn' = 'pressed'

    const finish = (): void => {
      if (listening.signal.aborted) return
      listening.abort()
      stop.current = null
      setDraggedId(null)
      if (phase !== 'pressed') void window.hub.dragTab(id, 'drop')
    }
    const onMove = (event: globalThis.PointerEvent): void => {
      if (event.pointerId !== down.pointerId) return
      // 앱이 놓은 것을 알지 못했다.
      if ((event.buttons & 1) === 0) return finish()
      const { clientX: x, clientY: y } = event
      if (phase === 'pressed') {
        if (Math.hypot(x - down.clientX, y - down.clientY) < START_PX) return
        phase = 'bar'
        setDraggedId(id)
        // 창 밖과 사이트 화면 위에서도 이어지고, 놓을 때 탭이 눌리지 않는다.
        bar.current?.setPointerCapture(event.pointerId)
      }
      if (phase === 'bar' && isOutside(event, LEAVE_PX)) {
        phase = 'torn'
        return void window.hub.dragTab(id, 'tear')
      }
      if (phase === 'torn' && isOutside(event, 0)) return void window.hub.dragTab(id, 'move')
      const before = beforeAt(bar.current, x, id)
      if (phase === 'bar' && isPlaced(bar.current, id, before)) return
      phase = 'bar'
      void window.hub.placeTab(id, before)
    }
    const options = { signal: listening.signal }
    window.addEventListener('pointermove', onMove, options)
    window.addEventListener('pointerup', finish, options)
    window.addEventListener('pointercancel', finish, options)
    // 터치는 누른 단추에서 탭 줄로 넘어올 때도 온다.
    const onLost = (event: Event): void => {
      if (event.target === bar.current) finish()
    }
    window.addEventListener('lostpointercapture', onLost, options)
    stop.current = () => listening.abort()
  }

  return { bar, draggedId, mark, onPointerDown }
}
