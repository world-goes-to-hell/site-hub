import { randomUUID } from 'node:crypto'
import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  HandlerDetails,
  Session,
  WebContents,
  WindowOpenHandlerResponse
} from 'electron'
import type { Site } from '../../shared/types'
import { parseWebUrl, screenEnv } from '../../shared/url-match'
import type { SiteContents } from '../autofill/controller'
import { bindShortcuts, isPageCommand } from '../shortcuts'
import { askToClose } from './closing'
import { bindContextMenu, type MenuContext } from './context-menu'
import { decidePanelOpen, decideWindowOpen, isNavigationAllowed } from './navigation-policy'
import type { PageCommands } from './page-commands'
import { rememberWebUrl, sitePreferences, watchContents, webUrlOf } from './site-contents'

/** 팝업을 띄운 탭. 팝업이 띄운 팝업도 처음 탭의 것이다. */
export interface PopupOwner {
  readonly tabId: string
  readonly siteId: string | null
  /** 빠른 채팅 창. 다른 origin의 링크는 앱의 탭에서 연다. */
  readonly linksInTab?: boolean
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
  /** 팝업이 닫혔다. */
  onClosed(): void
}

export interface Popup extends PopupOwner {
  readonly id: string
  readonly window: BrowserWindow
  readonly contents: WebContents
}

const PROD_PREFIX = '[운영] '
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
    webPreferences: sitePreferences(owner.siteId, owner.tabId)
  }
}

/** 탭과 팝업이 새 창을 열려고 할 때 어디서 열지 정하고, 앱 안에 띄운 창을 관리한다. */
export class Popups {
  private list: readonly Popup[] = []
  /** 주소를 열려고 띄웠지만 아직 아무 화면도 열리지 않은 팝업의 id. */
  private unopened: ReadonlySet<string> = new Set()
  private readonly watched = new WeakSet<Session>()

  constructor(private readonly deps: PopupDeps) {}

  /** 탭이나 팝업의 화면에 건다. */
  attach(contents: WebContents, owner: PopupOwner): void {
    contents.setWindowOpenHandler((details) => this.decide(contents, owner, details))
    contents.on('did-create-window', (window, { url }) =>
      this.adopt(contents, owner, window, url)
    )
    this.deps.commands.watch(contents, owner.siteId)
    bindContextMenu(contents, {
      linkOpens: (url) => this.linkTarget(contents, owner, url),
      openLink: (url) => this.openLink(contents, owner, url),
      onNotice: this.deps.onNotice
    })
  }

  private decideLink(contents: WebContents, { siteId }: PopupOwner, url: string) {
    const request = { url, frameName: '', disposition: 'foreground-tab', hasPostBody: false }
    return decidePanelOpen(request, siteId, webUrlOf(contents), this.deps.sites())
  }

  private linkTarget(contents: WebContents, owner: PopupOwner, url: string): MenuContext['linkOpens'] {
    const { kind } = this.decideLink(contents, owner, url)
    if (kind === 'tab' || kind === 'site-tab') return 'tab'
    return kind === 'child' ? 'window' : null
  }

  /** 같은 사이트의 링크는 로그인을 함께 쓰는 새 창으로, 그 밖의 링크는 앱의 탭으로 연다. */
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

  /** 파일만 내려받은 팝업은 빈 창으로 남으므로, 내려받기가 끝나면 닫는다. */
  watchDownloads(target: Session): void {
    if (this.watched.has(target)) return
    this.watched.add(target)
    target.on('will-download', (_event, item, contents) => {
      const popup = this.find(contents)
      if (!popup) return
      item.once('done', () => {
        if (this.unopened.has(popup.id) && !popup.window.isDestroyed()) popup.window.close()
      })
    })
  }

  /** 나가도 되는지 물으며 하나씩 닫는다. 머무르기를 고르면 멈추고 false를 돌려준다. */
  async requestCloseAll(tabId: string): Promise<boolean> {
    for (const { window, contents } of this.list.filter((popup) => popup.tabId === tabId)) {
      if (window.isDestroyed()) continue
      const steps = { close: () => window.close(), force: () => window.destroy() }
      if (!(await askToClose(contents, steps))) return false
    }
    return true
  }

  /** 페이지가 나가기를 막아도 닫는다. */
  closeAll(tabId: string): void {
    this.list.filter((popup) => popup.tabId === tabId).forEach(({ window }) => window.destroy())
  }

  /** 사이트의 환경이 바뀌었을 수 있을 때 부른다. */
  refreshTitles(): void {
    this.list.forEach((popup) => this.showTitle(popup))
  }

  private decide(
    contents: WebContents,
    owner: PopupOwner,
    { url, frameName, disposition, postBody, features }: HandlerDetails
  ): WindowOpenHandlerResponse {
    const { deps } = this
    if (!deps.isTabOpen(owner.tabId)) return { action: 'deny' }
    const request = { url, frameName, disposition, hasPostBody: Boolean(postBody) }
    const currentUrl = webUrlOf(contents)
    const sites = deps.sites()
    const decided =
      owner.linksInTab && owner.siteId !== null
        ? decidePanelOpen(request, owner.siteId, currentUrl, sites)
        : decideWindowOpen(request, owner.siteId, currentUrl, sites)
    if (decided.kind === 'child' && isNavigationAllowed(url, true, currentUrl)) {
      // 띄운 화면이 이동하거나 닫혀도 남긴다. 탭이 닫힐 때는 closeAll이 닫는다.
      const overrideBrowserWindowOptions = windowOptions(features, owner)
      return { action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions }
    }
    // 페이지가 답을 기다리는 동안 다른 화면을 만들지 않는다.
    if (decided.kind === 'site-tab') setImmediate(() => deps.openSiteTab(decided.siteId, url))
    if (decided.kind === 'tab') setImmediate(() => deps.openTempTab(url))
    if (decided.kind === 'external') setImmediate(() => deps.openExternal(url))
    return { action: 'deny' }
  }

  private adopt(
    opener: WebContents,
    owner: PopupOwner,
    window: BrowserWindow,
    startUrl: string
  ): void {
    const { deps } = this
    const contents = window.webContents
    const id = randomUUID()
    const popup: Popup = { ...owner, id, window, contents }
    rememberWebUrl(contents, webUrlOf(opener))
    this.list = [...this.list, popup]
    if (parseWebUrl(startUrl)) this.unopened = new Set([...this.unopened, id])
    window.once('closed', () => {
      this.markOpened(id)
      this.list = this.list.filter((other) => other !== popup)
      deps.onClosed()
    })
    window.on('page-title-updated', (event, title) => {
      event.preventDefault()
      this.showTitle(popup, title)
    })
    watchContents(contents, {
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
    this.attach(contents, owner)
    this.bindKeys(popup)
    this.showTitle(popup)
  }

  private markOpened(id: string): void {
    this.unopened = new Set([...this.unopened].filter((other) => other !== id))
  }

  private bindKeys({ window, contents, siteId }: Popup): void {
    bindShortcuts(contents, (shortcut) => {
      if (window.isDestroyed()) return
      if (shortcut === 'search') this.deps.onSearch()
      else if (shortcut === 'close-tab') window.close()
      // 팝업에는 찾기 띠나 탭을 놓을 자리가 없다.
      else if (isPageCommand(shortcut)) this.deps.commands.run(contents, siteId, shortcut)
    })
  }

  /** 팝업에는 주소창과 경고 띠가 없으므로 창 제목으로 운영임을 알린다. */
  private showTitle({ window, contents, siteId }: Popup, title?: string): void {
    if (window.isDestroyed()) return
    const env = screenEnv(webUrlOf(contents), siteId, this.deps.sites())
    const name = title ?? contents.getTitle()
    const next = env === 'prod' ? `${PROD_PREFIX}${name}` : name
    if (window.getTitle() !== next) window.setTitle(next)
  }
}
