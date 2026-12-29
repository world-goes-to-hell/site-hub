import { screen, type BaseWindow } from 'electron'
import { TAB_BAR_HEIGHT, WINDOW_BUTTONS_WIDTH } from '../../shared/tab-bar'

export interface DragPoint {
  /** 앱 창의 왼쪽 끝에서 마우스까지의 거리. */
  readonly x: number
  readonly dropped: boolean
}

/**
 * 창의 제목 표시줄을 잡고 앱 창의 탭 줄로 끌어오는지 본다. 탭 줄 위에서 움직이거나 놓으면 자리를 알리고,
 * 벗어나면 null을 알린다. 처음부터 탭 줄에 겹쳐 있던 창은 한 번 벗어나야 받는다.
 */
export function watchWindowDrag(
  dragged: BaseWindow,
  main: BaseWindow,
  canDrop: () => boolean,
  report: (at: DragPoint | null) => void
): void {
  let wasOutside = false
  let shownAt: number | null = null

  const locate = (): number | null => {
    if (main.isDestroyed() || !main.isVisible() || main.isMinimized() || !canDrop()) return null
    const cursor = screen.getCursorScreenPoint()
    const bounds = main.getContentBounds()
    const [x, y] = [cursor.x - bounds.x, cursor.y - bounds.y]
    const isInside =
      x >= 0 && x < bounds.width - WINDOW_BUTTONS_WIDTH && y >= 0 && y < TAB_BAR_HEIGHT
    return isInside ? x : null
  }
  // 사용자가 옮길 때만 온다. 앱이 자리를 바꿀 때는 오지 않는다.
  dragged.on('will-move', () => {
    const x = locate()
    if (x === null) wasOutside = true
    const next = wasOutside ? x : null
    if (next === shownAt) return
    shownAt = next
    report(next === null ? null : { x: next, dropped: false })
  })
  dragged.on('moved', () => {
    const x = wasOutside ? locate() : null
    const wasShown = shownAt !== null
    wasOutside = false
    shownAt = null
    // 놓은 창은 탭이 되면 없어지므로, 이 이벤트가 끝난 뒤에 알린다.
    if (x !== null) setImmediate(() => report({ x, dropped: true }))
    else if (wasShown) report(null)
  })
}
