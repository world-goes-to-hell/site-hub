import type { ShortcutName } from '../shared/ipc-shell'
import { isPageCommand, type Shortcut } from './shortcuts'
import type { PageCommand } from './views/page-commands'

export interface ShortcutRouterDeps {
  readonly views: {
    isOverlayOpen(): boolean
    activeTabId(): string | null
    reopen(): void
    close(tabId: string): Promise<boolean>
    navigate(action: PageCommand): void
    moveTab(step: -1 | 1): void
  }
  readonly window: {
    close(): void
    toggleFullScreen(): void
  }
  /** 앱 화면이 하는 동작을 넘긴다. */
  forward(name: ShortcutName): void
  clearNotices(): void
}

/** 앱 화면의 동작 가운데 탭을 보고 있어야 하는 것. */
const NEEDS_TAB: ReadonlySet<ShortcutName> = new Set<ShortcutName>([
  'find',
  'find-next',
  'find-previous',
  'capture',
  'bookmark',
  'home'
])

/**
 * 검색은 앱 화면이 처리한다. 창이나 메뉴가 열린 동안에는 뒤의 탭을 건드리지 않는다.
 * 겹쳐 열지 않는 것은 앱 화면이 판단한다. 새 탭은 앱 화면에만 있어, 탭이 없을 때의 닫기도 넘긴다.
 */
export function createShortcutRouter(deps: ShortcutRouterDeps): (shortcut: Shortcut) => void {
  const { views, window, forward, clearNotices } = deps
  const onTab = (shortcut: PageCommand | 'move-tab-left' | 'move-tab-right' | 'close-tab', tabId: string): void => {
    if (shortcut === 'move-tab-left') return views.moveTab(-1)
    if (shortcut === 'move-tab-right') return views.moveTab(1)
    // 불러오기를 멈추는 Esc는 자주 눌리므로 알림을 남긴다.
    if (shortcut !== 'stop') clearNotices()
    if (shortcut === 'close-tab') void views.close(tabId)
    else views.navigate(shortcut)
  }

  return (shortcut) => {
    if (shortcut === 'search') return forward('search')
    if (shortcut === 'close-window') return window.close()
    if (shortcut === 'fullscreen') return window.toggleFullScreen()
    if (views.isOverlayOpen()) return
    if (shortcut === 'reopen-tab') return views.reopen()
    const tabId = views.activeTabId()
    if (isPageCommand(shortcut) || shortcut === 'move-tab-left' || shortcut === 'move-tab-right') {
      return tabId === null ? undefined : onTab(shortcut, tabId)
    }
    if (shortcut === 'close-tab') return tabId === null ? forward(shortcut) : onTab(shortcut, tabId)
    if (tabId !== null || !NEEDS_TAB.has(shortcut)) forward(shortcut)
  }
}
