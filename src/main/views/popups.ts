import { randomUUID } from 'node:crypto'
import type {
  BaseWindow,
  BrowserWindowConstructorOptions,
  HandlerDetails,
  Session,
  WebContents,
  WebContentsView,
  WindowOpenHandlerResponse
} from 'electron'
import type { Site } from '../../shared/types'
import { parseWebUrl } from '../../shared/url-match'
import type { SiteContents } from '../autofill/controller'
import { bindShortcuts, type Shortcut } from '../shortcuts'
import { bindContextMenu } from './context-menu'
import {
  decidePanelOpen,
  decideWindowOpen,
  isNavigationAllowed,
  keepInSpace,
  opensAsTab
} from './navigation-policy'
import { isAccountSpace } from './tab-profile'
import type { PageCommands } from './page-commands'
import {
  isWindowShortcut,
  openPopupWindow,
  runWindowKey,
  showWindowTitle,
  type PopupWindow,
  type PopupWindowOptions
} from './popup-window'
import {
  rememberWebUrl,
  sitePreferences,
  switchableWatcher,
  watchContents,
  webUrlOf,
  type ContentsWatcher
} from './site-contents'

/** 팝업을 띄운 탭. 팝업이 띄운 팝업도 처음 탭의 것이다. */
export interface PopupOwner {
  readonly tabId: string
  readonly siteId: string | null
  /** 로그인 공간을 처음 만든 탭. 탭으로 옮긴 화면은 띄운 탭의 공간을 계속 쓴다. */
  readonly spaceId: string
  /** 빠른 채팅 창. 다른 origin의 링크는 앱의 탭에서 연다. */
  readonly linksInTab?: boolean
}

/** 탭이 받는 단축키. */
export interface TabKeys {
  run(shortcut: Shortcut): void
  handles(shortcut: Shortcut): boolean
}

/** 새 창에서 떼어 냈거나 처음부터 탭으로 연 화면. */
export interface MovedPopup {
  /** 옮긴 뒤에는 탭의 id다. 이 화면에 대해 기억하는 것(로그인 화면 등)이 이어진다. */
  readonly id: string
  readonly siteId: string | null
  readonly spaceId: string
  readonly openerId: string
  readonly view: WebContentsView
  readonly startUrl: string
  /** 보던 탭에 머문다(Ctrl+클릭). */
  readonly inBackground: boolean
  /** 화면의 알림과 단축키를 받을 곳을 바꾼다. */
  handOver(watcher: ContentsWatcher, keys: TabKeys): void
}

export interface PopupDeps {
  readonly commands: PageCommands
  sites(): readonly Site[]
  isTabOpen(tabId: string): boolean
  openSiteTab(siteId: string, url: string): void
  openExternal(url: string): void
  openTempTab(url: string): void
  onSearch(): void
  onNavigated(popupId: string, url: string, sameDocument: boolean): void
  onNotice(notice: string): void
  onMail(url: string): void
  /** 새 창을 띄웠다. */
  onOpened(popupId: string, window: BaseWindow): void
  /** 팝업을 탭으로 옮기거나, 링크를 새 탭으로 연다. */
  onMoved(popup: MovedPopup): void
  /** 팝업이 닫혔다. */
  onClosed(): void
}

export interface Popup extends PopupOwner, Pick<MovedPopup, 'handOver'> {
  readonly id: string
  readonly frame: PopupWindow
  readonly contents: WebContents
}

const DEFAULT_SIZE = { width: 1100, height: 800 }
/** 창 옵션(features)은 페이지가 정한다. 보이지 않거나 닫을 수 없는 창은 만들지 못하게 한다. */
const VISIBLE_WINDOW: BrowserWindowConstructorOptions = {
  show: true,
  opacity: 1,
  frame: true,
  transparent: false,
  closable: true,
  focusable: true,
  skipTaskbar: false,
  alwaysOnTop: false,
  kiosk: false,
  modal: false,
  useContentSize: true
}

function windowOptions(features: string, owner: PopupOwner): BrowserWindowConstructorOptions {
  const hasSize = /(^|,)\s*(width|height)\s*=/i.test(features)
  return {
    ...VISIBLE_WINDOW,
    ...(hasSize ? {} : DEFAULT_SIZE),
    webPreferences: sitePreferences(owner.siteId, owner.spaceId)
  }
}

/** 탭과 팝업이 새 창을 열려고 할 때 어디서 열지 정하고, 앱 안에 띄운 창을 관리한다. */
export class Popups {
  private list: readonly Popup[] = []
  /** 주소를 열려고 띄웠지만 아직 아무 화면도 열리지 않은 팝업이나 탭의 id. */
  private unopened: ReadonlySet<string> = new Set()
  private readonly watched = new WeakSet<Session>()
  /** 화면마다 속한 탭. 탭으로 옮기면 그 탭 자신이 된다. */
  private readonly owners = new WeakMap<WebContents, PopupOwner>()

  constructor(private readonly deps: PopupDeps) {}

  /** 탭이나 팝업의 화면에 건다. */
  attach(contents: WebContents, first: PopupOwner): void {
    this.owners.set(contents, first)
    const owner = (): PopupOwner => this.owners.get(contents) ?? first
    contents.setWindowOpenHandler((details) => this.decide(contents, owner(), details))
    this.deps.commands.watch(contents, first.siteId)
    bindContextMenu(contents, {
      canOpenLink: (url) => this.canOpenLink(contents, owner(), url),
      openLink: (url) => this.openLink(contents, owner(), url),
      onNotice: this.deps.onNotice
    })
  }

  private decideLink(contents: WebContents, { siteId, spaceId }: PopupOwner, url: string) {
    const request = { url, frameName: '', disposition: 'foreground-tab', hasPostBody: false }
    // 임시 탭은 탭마다 로그인 공간이 다르므로, 같은 조직의 링크를 탭으로 열면 로그인이 끊긴다.
    const decide = siteId === null ? decideWindowOpen : decidePanelOpen
    const decided = decide(request, siteId, webUrlOf(contents), this.deps.sites())
    return keepInSpace(decided, isAccountSpace(spaceId))
  }

  private canOpenLink(contents: WebContents, owner: PopupOwner, url: string): boolean {
    const { kind } = this.decideLink(contents, owner, url)
    return kind === 'tab' || kind === 'site-tab' || kind === 'child'
  }

  /** 같은 사이트의 링크는 로그인을 함께 쓰는 탭으로, 그 밖의 링크는 임시 탭으로 연다. */
  private openLink(contents: WebContents, owner: PopupOwner, url: string): void {
    const decided = this.decideLink(contents, owner, url)
    if (decided.kind === 'site-tab') this.deps.openSiteTab(decided.siteId, url)
    else if (decided.kind === 'tab') this.deps.openTempTab(url)
    else if (decided.kind === 'child') {
      // 페이지가 연 것처럼 띄워야 로그인과 보낸 곳(referrer)이 이어진다.
      const script = `void window.open(${JSON.stringify(url)}, '_blank')`
      contents.executeJavaScript(script, true).catch(() => undefined)
    }
  }

  find(contents: SiteContents): Popup | undefined {
    return this.list.find((popup) => popup.contents === contents)
  }

  /** 파일만 내려받은 팝업과 새 탭은 빈 화면으로 남으므로, 내려받기가 끝나면 닫는다. */
  watchDownloads(target: Session): void {
    if (this.watched.has(target)) return
    this.watched.add(target)
    target.on('will-download', (_event, item, contents) => {
      const popup = this.find(contents)
      const id = popup?.id ?? this.owners.get(contents)?.tabId
      if (id === undefined || !this.unopened.has(id)) return
      item.once('done', () => {
        if (!this.unopened.has(id) || contents.isDestroyed()) return
        if (popup) void popup.frame.close()
        else contents.close()
      })
    })
  }

  /** 나가도 되는지 물으며 하나씩 닫는다. 머무르기를 고르면 멈추고 false를 돌려준다. */
  async requestCloseAll(tabId: string): Promise<boolean> {
    for (const { frame } of this.list.filter((popup) => popup.tabId === tabId)) {
      if (!(await frame.close())) return false
    }
    return true
  }

  /** 페이지가 나가기를 막아도 닫는다. */
  closeAll(tabId: string): void {
    this.list.filter((popup) => popup.tabId === tabId).forEach(({ frame }) => frame.destroy())
  }

  /** 사이트의 환경이 바뀌었을 수 있을 때 부른다. */
  refreshTitles(): void {
    this.list.forEach((popup) => this.showTitle(popup))
  }

  private decide(
    contents: WebContents,
    owner: PopupOwner,
    details: HandlerDetails
  ): WindowOpenHandlerResponse {
    const { url, frameName, disposition, postBody, features } = details
    const { deps } = this
    if (!deps.isTabOpen(owner.tabId)) return { action: 'deny' }
    const request = { url, frameName, disposition, hasPostBody: Boolean(postBody) }
    const currentUrl = webUrlOf(contents)
    const sites = deps.sites()
    const routed =
      owner.linksInTab && owner.siteId !== null
        ? decidePanelOpen(request, owner.siteId, currentUrl, sites)
        : decideWindowOpen(request, owner.siteId, currentUrl, sites)
    const decided = keepInSpace(routed, isAccountSpace(owner.spaceId))
    if (decided.kind === 'child' && isNavigationAllowed(url, true, currentUrl)) {
      // 띄운 화면이 이동하거나 닫혀도 남긴다. 탭이 닫힐 때는 closeAll이 닫는다.
      const overrideBrowserWindowOptions = windowOptions(features, owner)
      return {
        action: 'allow',
        outlivesOpener: true,
        overrideBrowserWindowOptions,
        createWindow: (options) => this.create(contents, owner, options, details)
      }
    }
    // 페이지가 답을 기다리는 동안 다른 화면을 만들지 않는다.
    if (decided.kind === 'site-tab') setImmediate(() => deps.openSiteTab(decided.siteId, url))
    if (decided.kind === 'tab') setImmediate(() => deps.openTempTab(url))
    if (decided.kind === 'external') setImmediate(() => deps.openExternal(url))
    return { action: 'deny' }
  }

  private create(
    opener: WebContents,
    owner: PopupOwner,
    options: PopupWindowOptions,
    { url, referrer, postBody, disposition }: HandlerDetails
  ): WebContents {
    const isTab = opensAsTab(disposition)
    const frame = openPopupWindow(isTab ? { ...options, show: false } : options)
    const { webContents } = frame.view
    const id = this.adopt(opener, owner, frame, url)
    if (isTab) this.moveToTab(id, url, disposition === 'background-tab')
    // Ctrl+클릭처럼 페이지가 만든 화면이 없으면 앱이 주소를 연다.
    if (!options.webContents) {
      const type = postBody && [postBody.contentType, postBody.boundary && `boundary=${postBody.boundary}`]
      const posted = type && {
        postData: postBody.data as Electron.LoadURLOptions['postData'],
        extraHeaders: `content-type: ${type.filter(Boolean).join('; ')}`
      }
      webContents.loadURL(url, { httpReferrer: referrer, ...posted }).catch(() => undefined)
    }
    return webContents
  }

  /** 그런 새 창이 없으면 아무 일도 하지 않는다. */
  moveToTab(id: string, url = '', inBackground = false): void {
    const popup = this.list.find((other) => other.id === id)
    if (!popup || popup.contents.isDestroyed()) return
    const { siteId, spaceId, tabId: openerId, contents, handOver, frame } = popup
    this.list = this.list.filter((other) => other !== popup)
    contents.once('did-navigate', () => this.markOpened(id))
    contents.once('destroyed', () => this.markOpened(id))
    this.owners.set(contents, { tabId: id, siteId, spaceId })
    frame.release()
    const startUrl = contents.getURL() || url
    this.deps.onMoved({ id, siteId, spaceId, openerId, view: frame.view, startUrl, inBackground, handOver })
    frame.destroy()
  }

  private adopt(
    opener: WebContents,
    owner: PopupOwner,
    frame: PopupWindow,
    startUrl: string
  ): string {
    const { deps } = this
    const { window } = frame
    const contents = frame.view.webContents
    const id = randomUUID()
    const { watcher, switchTo } = switchableWatcher({
      isPopup: true,
      window,
      onNavigated: (url, sameDocument) => {
        this.markOpened(id)
        deps.onNavigated(id, url, sameDocument)
        this.showTitle(popup)
      },
      onNotice: deps.onNotice,
      onCrashed: deps.onNotice,
      onMail: deps.onMail
    })
    let tabKeys: TabKeys | null = null
    const popup: Popup = {
      ...owner,
      id,
      frame,
      contents,
      handOver: (next, keys) => {
        switchTo(next)
        tabKeys = keys
      }
    }
    rememberWebUrl(contents, webUrlOf(opener))
    this.list = [...this.list, popup]
    if (parseWebUrl(startUrl)) this.unopened = new Set([...this.unopened, id])
    window.once('closed', () => {
      // 탭이 된 화면은 창만 없어진 것이다.
      if (!this.list.includes(popup)) return
      this.markOpened(id)
      this.list = this.list.filter((other) => other !== popup)
      deps.onClosed()
    })
    contents.on('page-title-updated', (_event, title) => this.showTitle(popup, title))
    watchContents(contents, watcher)
    this.attach(contents, owner)
    deps.onOpened(id, window)
    bindShortcuts(
      contents,
      (shortcut) => (tabKeys ? tabKeys.run(shortcut) : this.runKey(popup, shortcut)),
      { pageKeys: true, handles: (shortcut) => (tabKeys?.handles ?? isWindowShortcut)(shortcut) }
    )
    this.showTitle(popup)
    return id
  }

  private markOpened(id: string): void {
    this.unopened = new Set([...this.unopened].filter((other) => other !== id))
  }

  private runKey({ frame, contents, siteId }: Popup, shortcut: Shortcut): void {
    runWindowKey(shortcut, {
      window: frame.window,
      search: () => this.deps.onSearch(),
      close: () => void frame.close(),
      page: (command) => this.deps.commands.run(contents, siteId, command)
    })
  }

  private showTitle({ frame: { window }, contents, siteId }: Popup, title?: string): void {
    showWindowTitle(window, contents, siteId, this.deps.sites(), title)
  }
}
