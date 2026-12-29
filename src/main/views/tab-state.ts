import type { WebContents, WebContentsView } from 'electron'
import type { TabState } from '../../shared/ipc-shell'
import type { Site } from '../../shared/types'
import { parseWebUrl, screenEnv } from '../../shared/url-match'
import { popupWindowOf } from './popup-window'
import { webUrlOf, type ContentsWatcher, type LoadFailure } from './site-contents'
import type { ViewManagerDeps } from './view-manager-types'

export interface Tab {
  readonly id: string
  readonly siteId: string | null
  /** 로그인 공간을 처음 만든 탭. 새 창에서 옮겨 온 탭은 띄운 탭의 것을, 다른 계정으로 연 탭은 계정의 것을 쓴다. */
  readonly spaceId: string
  /** 새 창에서 옮겨 왔거나 다른 탭이 띄웠다. 사이트의 원래 탭으로 보지 않는다. */
  readonly fromPopup: boolean
  /** 이 탭을 띄운 탭. 닫으면 그 탭으로 돌아간다. */
  readonly openerId?: string
  /** 다른 계정으로 연 탭의 계정 이름. 원래 탭이 아니고 언제나 탭 줄에 있다. */
  readonly account?: string
  /** 새 창으로 떼어 냈다. 목록에는 그대로 있고 탭 줄에만 보이지 않는다. */
  readonly detached?: boolean
  readonly view: WebContentsView
  /** 첫 화면이 열리기 전이나 열지 못했을 때 보여 줄 주소. */
  readonly startUrl: string
}

/** 다른 곳으로 옮겨 간 뒤에는 앞 화면의 아이콘을 보이지 않는다. */
export interface TabIcon {
  readonly origin: string
  readonly icon: string
}

export function describeTab(
  { id, siteId, fromPopup, account, detached, view, startUrl }: Tab,
  sites: readonly Site[],
  loadError: string | null,
  kept: TabIcon | undefined
): TabState {
  const contents = view.webContents
  const url = contents.getURL() || startUrl
  // blob 화면에서도 만든 화면의 환경을 보여 준다.
  const webUrl = parseWebUrl(url) ? url : webUrlOf(contents)
  return {
    id,
    siteId,
    fromPopup,
    account,
    detached,
    title: contents.getTitle(),
    url,
    canGoBack: contents.navigationHistory.canGoBack(),
    canGoForward: contents.navigationHistory.canGoForward(),
    loading: contents.isLoadingMainFrame(),
    insecure: parseWebUrl(webUrl)?.protocol === 'http:',
    screenEnv: screenEnv(webUrl, siteId, sites),
    icon: kept && parseWebUrl(webUrl)?.origin === kept.origin ? kept.icon : undefined,
    loadError,
    zoom: Math.round(contents.getZoomFactor() * 100)
  }
}

export interface TabHooks {
  onDestroyed(): void
  onMail(url: string): void
  /** null이면 새로 열기 시작한 것이다. */
  onFailure(failure: LoadFailure | null): void
  onAskLeave(): void
}

export function tabWatcher({ id, fromPopup, view }: Tab, deps: ViewManagerDeps, hooks: TabHooks): ContentsWatcher {
  const contents = view.webContents
  return {
    // 옮겨 온 화면은 새 창처럼 빈 화면으로도 이동할 수 있다.
    isPopup: fromPopup,
    get window() {
      return popupWindowOf(contents) ?? deps.window
    },
    onNavigated: (url, sameDocument) => {
      deps.onNavigated(id, url, sameDocument)
      deps.onChange()
    },
    onNotice: deps.onNotice,
    onMail: hooks.onMail,
    onStarted: () => hooks.onFailure(null),
    onFailed: hooks.onFailure,
    onCrashed: (message) => hooks.onFailure({ message, url: '' }),
    onAskLeave: hooks.onAskLeave
  }
}

export function followTab(contents: WebContents, { onChange }: ViewManagerDeps, hooks: TabHooks): void {
  contents.on('did-start-loading', onChange)
  contents.on('did-stop-loading', onChange)
  contents.on('page-title-updated', onChange)
  contents.once('destroyed', hooks.onDestroyed)
}
