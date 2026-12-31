import { join } from 'node:path'
import { session, type BaseWindow, type WebContents, type WebPreferences } from 'electron'
import { TEMP_TAB_ARG } from '../../shared/ipc-site'
import { parseWebUrl } from '../../shared/url-match'
import { confirmLeave } from '../native-dialogs'
import { isMailLink, isNavigationAllowed } from './navigation-policy'
import { isAccountSpace } from './tab-profile'

/** 이동하다가 다른 이동으로 바뀐 경우. 오류가 아니다. */
const ERR_ABORTED = -3

/** AI 화면의 로그인 공간. 메모리에만 있고 창을 닫으면 지운다. */
const AGENT_PREFIX = 'agent-'

export function partitionFor(siteId: string): string {
  return `persist:site-${siteId}`
}

/** 로그인 공간의 정보를 모두 지운다. */
export async function clearPartition(partition: string): Promise<void> {
  const target = session.fromPartition(partition)
  // 진행 중인 응답이 지운 뒤에 쿠키를 다시 쓰지 않게 한다.
  await target.closeAllConnections()
  await target.clearStorageData()
  await Promise.all([target.clearCache(), target.clearAuthCache()])
  await target.cookies.flushStore()
}

/** 화면마다 마지막으로 연 웹 주소. 팝업은 띄운 화면의 주소로 시작한다. */
const lastWebUrls = new WeakMap<WebContents, string>()

export function rememberWebUrl(contents: WebContents, url: string): void {
  if (parseWebUrl(url)) lastWebUrls.set(contents, url)
}

/** 화면의 프로세스가 끝나면 frame을 읽는 것만으로 오류가 난다. */
function frameUrlOf(contents: WebContents): string {
  try {
    return contents.mainFrame.url
  } catch {
    return ''
  }
}

/** 지금 보이는 화면의 웹 주소. 빈 화면이나 blob이면 그것을 만든 화면의 주소다. */
export function webUrlOf(contents: WebContents): string {
  const url = frameUrlOf(contents)
  return parseWebUrl(url) ? url : (lastWebUrls.get(contents) ?? '')
}

/**
 * 탭과 그 탭이 띄운 팝업이 함께 쓴다. 임시 탭에는 window.siteHub만 주지 않는다.
 * spaceId는 임시 탭, 다른 계정으로 연 탭, AI 화면의 로그인 공간이다. 등록한 사이트의 보통 탭은
 * 사이트마다 하나를 쓴다.
 */
export function sitePreferences(siteId: string | null, spaceId: string): WebPreferences {
  const isOwnSpace = isAccountSpace(spaceId) || spaceId.startsWith(AGENT_PREFIX)
  const scope =
    siteId === null
      ? { partition: `temp-${spaceId}`, additionalArguments: [TEMP_TAB_ARG] }
      : { partition: isOwnSpace ? spaceId : partitionFor(siteId) }
  return {
    ...scope,
    preload: join(__dirname, '../preload/site.js'),
    // 로그인 화면이 frame 안에 있는 사이트가 있다. 어느 frame에 채울지는 controller가 정한다.
    // 단축키도 입력이 있는 frame에서 알려야 한다.
    nodeIntegrationInSubFrames: true,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webviewTag: false,
    plugins: true
  }
}

export interface LoadFailure {
  readonly message: string
  readonly url: string
}

const CRASHED = '화면이 예기치 않게 종료되었습니다.'

export interface ContentsWatcher {
  readonly isPopup: boolean
  /** 나갈지 묻는 창을 띄울 창. */
  readonly window: BaseWindow
  /** 화면이 이동했다. 문서가 바뀌지 않은 이동이면 sameDocument가 true다. */
  onNavigated(url: string, sameDocument: boolean): void
  onNotice(notice: string): void
  /** 같은 화면에서 메일 링크를 따라갔다. 화면은 이동하지 않는다. */
  onMail(url: string): void
  /** 새 문서를 열기 시작했다. */
  onStarted?(): void
  onFailed?(failure: LoadFailure): void
  /** 화면의 프로세스가 끝나 빈 화면이 됐다. */
  onCrashed(message: string): void
  /** 나갈지 묻는 창을 띄우기 직전. */
  onAskLeave?(): void
  /** 있으면 묻는 창을 띄우지 않고 이 답을 쓴다. true면 나간다. */
  askLeave?(): boolean
}

/** 화면을 새 창에서 탭으로 옮기면 알림을 받을 곳이 바뀐다. 처리를 다시 걸지 않고 받을 곳만 바꾼다. */
export function switchableWatcher(first: ContentsWatcher): {
  readonly watcher: ContentsWatcher
  switchTo(next: ContentsWatcher): void
} {
  let current = first
  const watcher: ContentsWatcher = {
    get isPopup() {
      return current.isPopup
    },
    get window() {
      return current.window
    },
    onNavigated: (...move) => current.onNavigated(...move),
    onNotice: (notice) => current.onNotice(notice),
    onMail: (url) => current.onMail(url),
    onStarted: () => current.onStarted?.(),
    onFailed: (failure) => current.onFailed?.(failure),
    onCrashed: (message) => current.onCrashed(message),
    onAskLeave: () => current.onAskLeave?.(),
    get askLeave() {
      return current.askLeave
    }
  }
  return {
    watcher,
    switchTo: (next) => {
      current = next
    }
  }
}

/** 탭과 팝업의 화면에 똑같이 거는 처리. */
export function watchContents(contents: WebContents, watcher: ContentsWatcher): void {
  const guard = (event: Electron.Event, url: string): void => {
    if (!isNavigationAllowed(url, watcher.isPopup, webUrlOf(contents))) event.preventDefault()
  }
  contents.on('will-navigate', (event) => {
    guard(event, event.url)
    if (event.isMainFrame && isMailLink(event.url)) watcher.onMail(event.url)
  })
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame) guard(event, event.url)
  })
  contents.on('did-navigate', (_event, url) => {
    rememberWebUrl(contents, url)
    watcher.onNavigated(url, false)
  })
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (!isMainFrame) return
    rememberWebUrl(contents, url)
    watcher.onNavigated(url, true)
  })
  contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) watcher.onStarted?.()
  })
  contents.on('render-process-gone', () => {
    if (!contents.isDestroyed()) watcher.onCrashed(CRASHED)
  })
  contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === ERR_ABORTED) return
    const message = `페이지를 열지 못했습니다. (${description || code})`
    watcher.onFailed?.({ message, url })
    watcher.onNotice(message)
  })
  // 처리하지 않으면 Electron이 아무 표시 없이 이동을 취소한다. preventDefault가 '나가기'다.
  contents.on('will-prevent-unload', (event) => {
    watcher.onAskLeave?.()
    const { askLeave } = watcher
    if (askLeave ? askLeave() : confirmLeave(watcher.window)) event.preventDefault()
  })
}
