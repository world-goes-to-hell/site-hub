import type { AppState } from '../../shared/ipc-shell'
import { counterpartDestination } from '../../shared/counterpart'
import type { Overlay } from './components/OverlayLayer'

/** 보고 있는 화면을 상대 환경에서 여는 동작. 주소는 main이 다시 계산한다. */
export function counterpartActions(
  { sites, tabs, activeTabId }: AppState,
  show: (overlay: Overlay) => void,
  closeAndRun: (request: Promise<void>) => void
) {
  const open = (tabId: string, siteId: string, url?: string): void =>
    closeAndRun(window.hub.openCounterpart(tabId, siteId, url))
  return {
    dev(siteId: string): void {
      if (activeTabId) open(activeTabId, siteId)
    },
    prod(siteId: string): void {
      const tab = tabs.find(({ id }) => id === activeTabId)
      const destination = tab && counterpartDestination(tab, siteId, sites, tabs)
      if (!destination) return
      // 주소를 새로 열지 않으면 사이트를 여는 것과 같으므로 묻지 않는다.
      if (destination.url === undefined) return open(tab.id, siteId)
      show({ kind: 'open-prod', tabId: tab.id, siteId, url: destination.url })
    },
    confirmProd: (tabId: string, siteId: string, url: string): void => open(tabId, siteId, url)
  }
}
