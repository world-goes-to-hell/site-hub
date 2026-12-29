import { useShortcut } from './hooks'
import type { NewTab } from './new-tab'
import { NEW_TAB_STOP, stopFor } from './tab-cycle'

interface NavigationShortcuts {
  /** 탭 줄에 보이는 탭의 id. */
  readonly bar: readonly string[]
  readonly activeTabId: string | null
  readonly newTab: Pick<NewTab, 'open' | 'active'>
  activate(tabId: string | null): void
  openNewTab(): void
  goHome(): void
  /** 보고 있는 화면을 사이트로 등록하거나, 등록한 사이트를 고친다. */
  bookmark(): void
  showDownloads(): void
}

/** 탭을 고르는 단축키와 탭 줄, 주소 줄 둘레의 동작. */
export function useNavigationShortcuts(actions: NavigationShortcuts): void {
  useShortcut((name) => {
    if (name === 'new-tab') return actions.openNewTab()
    if (name === 'home') return actions.goHome()
    if (name === 'bookmark') return actions.bookmark()
    if (name === 'downloads') return actions.showDownloads()
    const { bar, newTab, activeTabId } = actions
    const current = newTab.active ? NEW_TAB_STOP : activeTabId
    const stop = stopFor(name, { bar, newTab: newTab.open, current })
    if (stop === undefined) return
    if (stop === NEW_TAB_STOP) actions.openNewTab()
    else actions.activate(stop)
  })
}
