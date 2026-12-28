import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { session, systemPreferences, WebContentsView, type BrowserWindow, type NativeImage, type Session, type WebContents } from 'electron'
import type { ContentBounds, FindResult, FindStep, NavigateAction, TabState } from '../../shared/ipc-shell'
import { RISE_MS, RISE_PX, SLIDE_MS, slideFrame, slides } from '../../shared/motion'
import { otherOf, pairHas, pairOf, type SplitPair, type SplitTarget } from '../../shared/split-view'
import { activeAfterClose } from '../../shared/tab-bar'
import { sessionOf, type SavedTab, type TabSession } from '../../shared/tab-session'
import type { Site } from '../../shared/types'
import { parseWebUrl, screenEnv } from '../../shared/url-match'
import type { SiteContents, SiteTab } from '../autofill/controller'
import { bindShortcuts, type Shortcut } from '../shortcuts'
import { CHAT_ID, type ViewPlace } from './chat-dock'
import { askToClose } from './closing'
import { createMotion } from './motion'
import { createRateLimit } from './navigation-policy'
import { createPageCommands, type PageCommand, type ZoomDeps } from './page-commands'
import { Popups } from './popups'
import {
  partitionFor,
  sitePreferences,
  watchContents,
  webUrlOf,
  type LoadFailure
} from './site-contents'

export interface ViewManagerDeps {
  readonly window: BrowserWindow
  sites(): readonly Site[]
  onChange(): void
  readonly zoom: Pick<ZoomDeps, 'saved' | 'save'>
  /** 보고 있는 탭에서 찾은 결과. */
  onFound(result: FindResult): void
  onShortcut(shortcut: Shortcut): void
  onNotice(notice: string): void
  /** 탭이나 팝업의 화면이 이동했다. 문서가 바뀌지 않은 이동이면 sameDocument가 true다. */
  onNavigated(screenId: string, url: string, sameDocument: boolean): void
  /** 새 창으로 열려던 주소가 다른 등록 사이트의 것이다. */
  onOpenSite(siteId: string, url: string): void
  onOpenExternal(url: string): void
  /** 로그인 공간을 쓰기 전에 부른다. siteId가 null이면 임시 탭이다. */
  protect(target: Session, siteId: string | null): void
  /** 사이트 화면의 자리나 보이는 상태가 바뀌었다. */
  onArrange(place: ViewPlace): void
  /** 사이트를 지우거나 옮기기 전에, 탭 밖에서 연 그 사이트의 화면도 닫는다. */
  onCloseSite(siteId: string): void
}

export interface ViewManager {
  tabs(): readonly TabState[]
  activeTabId(): string | null
  activeTab(): SiteTab | null
  /** 탭이나 탭이 띄운 팝업의 화면. 닫혔거나 모르는 화면이면 null이다. */
  tabOf(contents: SiteContents): SiteTab | null
  /** 이미 열려 있으면 그 탭으로 이동한다. */
  openSite(site: Site, url?: string): void
  /** 탭만 만들고 활성 탭은 바꾸지 않는다. */
  openInBackground(site: Site): void
  openTemp(url: string): void
  /** 지난번에 열어 둔 탭을 되살린다. 이미 열린 사이트는 건너뛴다. */
  restore(session: TabSession): void
  /** 마지막에 닫은 탭을 다시 연다. 없으면 아무 일도 하지 않는다. */
  reopen(): void
  activate(tabId: string | null): void
  /**
   * 사용자가 탭을 닫는다. 저장하지 않은 팝업과 탭은 먼저 묻는다.
   * 머무르기를 고르면 탭을 그대로 두고 false를 돌려준다.
   */
  close(tabId: string): Promise<boolean>
  /** 탭을 모두 close로 닫는다. 머무르기를 고르면 멈추고 false를 돌려준다. */
  requestCloseAll(): Promise<boolean>
  hasTabs(): boolean
  /** 묻지 않고 닫는다. 사이트를 지우거나 옮길 때 쓴다. */
  closeSite(siteId: string): void
  navigate(action: NavigateAction): void
  /** 보고 있는 탭에서 글자를 찾는다. 빈 글자면 표시를 지운다. */
  find(text: string, step: FindStep): void
  /** 찾기를 마치고 입력을 사이트 화면에 돌려준다. */
  stopFind(): void
  /** 탭이 아닌 화면(빠른 채팅)에서 누른 단축키. */
  runCommand(contents: WebContents, siteId: string, command: PageCommand): void
  setBounds(bounds: ContentBounds): void
  setOverlayOpen(open: boolean): void
  /** 나란히 놓은 탭. 둘 중 하나를 볼 때 함께 보인다. */
  splitPair(): SplitPair | null
  /** 보고 있는 탭 옆에 이미 연 탭이나 사이트를 놓는다. */
  split(target: SplitTarget): void
  /** 나란히 보기를 끝내고 이 탭만 본다. */
  endSplit(tabId: string): void
  /** 나란히 놓은 두 칸의 자리. */
  setPaneBounds(left: ContentBounds, right: ContentBounds): void
  /** 보이는 사이트 화면의 지금 모습. 탭 id마다의 data URL이고, 찍지 못한 화면은 빠진다. */
  captureShown(): Promise<Readonly<Record<string, string>>>
  /** 보고 있는 사이트 화면을 원래 크기로 찍는다(PNG data URL). 보이는 화면이 없으면 null이다. */
  captureActive(): Promise<string | null>
  /** 사이트 정보가 바뀐 뒤에 부른다. */
  refreshPopups(): void
  isOverlayOpen(): boolean
  /** 탭이 아닌 화면(빠른 채팅)의 새 창과 내려받기를 처리한다. 돌려받은 함수는 그 팝업을 닫는다. */
  attachPanel(contents: WebContents, siteId: string): () => void
  /** 빠른 채팅이 띄운 팝업을 나가도 되는지 물으며 닫는다. */
  requestClosePanelPopups(): Promise<boolean>
  /** 탭이나 팝업이 속한 사이트. */
  siteOf(contents: SiteContents): string | null
  /** 지금 창에 보이는 탭의 화면이다. */
  isShown(contents: SiteContents): boolean
  /** 임시 탭의 아이콘(data URL). 임시 탭이 아닌 화면은 무시한다. */
  setTabIcon(contents: WebContents, pageUrl: string, icon: string): void
  /** 메일 링크. 페이지가 메일 프로그램을 계속 띄우지 못하게 간격을 둔다. */
  openMail(url: string): void
  clearSiteData(siteId: string): Promise<void>
  /** 이번 실행에서 연 사이트의 쿠키를 디스크에 쓴다. */
  flushCookies(): Promise<void>
  /** 묻지 않고 모두 닫는다. */
  closeAll(): void
}

/** 다시 열 수 있는 닫은 탭의 수. */
const MAX_CLOSED = 20

/** 화면을 찍지 못해도 창은 열려야 한다. */
const CAPTURE_TIMEOUT_MS = 500
const CAPTURE_RETRY_MS = 100
const CAPTURE_QUALITY = 85

interface Tab {
  readonly id: string
  readonly siteId: string | null
  readonly view: WebContentsView
  /** 첫 화면이 열리기 전이나 열지 못했을 때 보여 줄 주소. */
  readonly startUrl: string
}

/** 다른 곳으로 옮겨 간 뒤에는 앞 화면의 아이콘을 보이지 않는다. */
interface TabIcon {
  readonly origin: string
  readonly icon: string
}

/** 페이지가 메일 프로그램을 계속 띄우지 못하게 한다. */
const MAIL_INTERVAL_MS = 2000

function load(contents: WebContents, url: string): void {
  // 실패는 did-fail-load에서 알린다.
  contents.loadURL(url).catch(() => undefined)
}

function describeTab(
  { id, siteId, view, startUrl }: Tab,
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

function toSiteTab({ id, siteId, view }: Tab): SiteTab {
  return { id, siteId, contents: view.webContents }
}

interface TabHooks {
  onDestroyed(): void
  onMail(url: string): void
  /** null이면 새로 열기 시작한 것이다. */
  onFailure(failure: LoadFailure | null): void
  onAskLeave(): void
}

function without<T>(map: ReadonlyMap<string, T>, removed: string): ReadonlyMap<string, T> {
  return new Map([...map].filter(([id]) => id !== removed))
}

function watch({ id, view }: Tab, deps: ViewManagerDeps, hooks: TabHooks): void {
  const contents = view.webContents
  const { onChange } = deps
  watchContents(contents, {
    isPopup: false,
    window: deps.window,
    onNavigated: (url, sameDocument) => {
      deps.onNavigated(id, url, sameDocument)
      onChange()
    },
    onNotice: deps.onNotice,
    onMail: hooks.onMail,
    onStarted: () => hooks.onFailure(null),
    onFailed: hooks.onFailure,
    onCrashed: (message) => hooks.onFailure({ message, url: '' }),
    onAskLeave: hooks.onAskLeave
  })
  contents.on('did-start-loading', onChange)
  contents.on('did-stop-loading', onChange)
  contents.on('page-title-updated', onChange)
  bindShortcuts(contents, deps.onShortcut)
  contents.once('destroyed', hooks.onDestroyed)
}

async function clearPartition(siteId: string): Promise<void> {
  const target = session.fromPartition(partitionFor(siteId))
  // 진행 중인 응답이 지운 뒤에 쿠키를 다시 쓰지 않게 한다.
  await target.closeAllConnections()
  await target.clearStorageData()
  await Promise.all([target.clearCache(), target.clearAuthCache()])
  await target.cookies.flushStore()
}

class SiteViews implements ViewManager {
  private list: readonly Tab[] = []
  private activeId: string | null = null
  private bounds: ContentBounds = { x: 0, y: 0, width: 0, height: 0 }
  private overlayOpen = false
  private pair: SplitPair | null = null
  /** 앱 화면이 두 칸을 그려 자리를 알려 주기 전에는 null이고, 그동안 사이트 화면을 숨긴다. */
  private panes: Readonly<Record<'left' | 'right', ContentBounds>> | null = null
  /** 닫은 탭. 마지막 것이 끝에 있다. 앱을 끄면 잊는다. */
  private closed: readonly SavedTab[] = []
  /** 탭마다 마지막 주소. 화면이 닫힌 뒤에는 화면에서 읽을 수 없다. */
  private lastUrls: ReadonlyMap<string, string> = new Map()
  /** 화면을 찍으며 입력을 앱 화면으로 옮겼고, 아직 열림·닫힘을 받지 못했다. */
  private focusTaken = false
  private usedSites: ReadonlySet<string> = new Set()
  private panelAttached = false
  /** 마지막으로 열지 못한 탭과 그 이유. 다시 열기 시작하면 지운다. */
  private failures: ReadonlyMap<string, LoadFailure> = new Map()
  /** 임시 탭의 아이콘. 저장하지 않고 탭이 있는 동안만 둔다. */
  private tabIcons: ReadonlyMap<string, TabIcon> = new Map()
  /** 닫아도 되는지 묻는 중인 탭. */
  private closing: ReadonlyMap<string, Promise<boolean>> = new Map()

  private readonly motion = createMotion(
    () => systemPreferences.getAnimationSettings().prefersReducedMotion
  )
  private readonly commands: ReturnType<typeof createPageCommands>
  private readonly popups: Popups
  /** 찾는 글자를 표시해 둔 탭. */
  private findingId: string | null = null
  private readonly allowMail = createRateLimit(MAIL_INTERVAL_MS)
  readonly openMail = (url: string): void => {
    if (this.allowMail()) setImmediate(() => this.deps.onOpenExternal(url))
  }

  constructor(private readonly deps: ViewManagerDeps) {
    this.commands = createPageCommands({ ...deps.zoom, changed: () => deps.onChange() })
    this.popups = new Popups({
      commands: this.commands,
      sites: () => deps.sites(),
      isTabOpen: (tabId) => (tabId === CHAT_ID ? this.panelAttached : this.findTab(tabId) !== undefined),
      openTempTab: (url) => {
        this.showMainWindow()
        this.openTemp(url)
      },
      openSiteTab: (siteId, url) => {
        this.showMainWindow()
        deps.onOpenSite(siteId, url)
      },
      openExternal: (url) => deps.onOpenExternal(url),
      onSearch: () => {
        this.showMainWindow()
        deps.onShortcut('search')
      },
      onNavigated: (...move) => deps.onNavigated(...move),
      onNotice: (notice) => deps.onNotice(notice),
      onMail: this.openMail,
      onClosed: () => deps.onChange()
    })
  }

  tabs(): readonly TabState[] {
    const sites = this.deps.sites()
    return this.list.map((tab) => {
      const loadError = this.failures.get(tab.id)?.message ?? null
      return describeTab(tab, sites, loadError, this.tabIcons.get(tab.id))
    })
  }

  setTabIcon(contents: WebContents, pageUrl: string, icon: string): void {
    const tab = this.list.find(({ view }) => view.webContents === contents)
    const origin = parseWebUrl(pageUrl)?.origin
    if (!tab || tab.siteId !== null || !origin) return
    this.tabIcons = new Map([...this.tabIcons, [tab.id, { origin, icon }]])
    this.deps.onChange()
  }

  activeTabId(): string | null {
    return this.activeId
  }

  activeTab(): SiteTab | null {
    const tab = this.findTab(this.activeId)
    return tab ? toSiteTab(tab) : null
  }

  tabOf(contents: SiteContents): SiteTab | null {
    const tab = this.list.find(({ view }) => view.webContents === contents)
    if (tab) return toSiteTab(tab)
    const popup = this.popups.find(contents)
    const parent = popup && this.findTab(popup.tabId)
    return parent ? { id: popup.id, siteId: popup.siteId, contents, parent: toSiteTab(parent) } : null
  }

  openSite(site: Site, url?: string): void {
    const opened = this.findSite(site.id)
    if (opened && url !== undefined) load(opened.view.webContents, url)
    this.activate((opened ?? this.add(site.id, url ?? site.url)).id)
  }

  openInBackground(site: Site): void {
    if (this.findSite(site.id)) return
    this.add(site.id, site.url)
    this.deps.onChange()
  }

  openTemp(url: string): void {
    this.activate(this.add(null, url).id)
  }

  restore({ tabs, active }: TabSession): void {
    const sites = new Set(this.deps.sites().map(({ id }) => id))
    const ids = tabs.map(({ siteId, url }) => {
      if (siteId === null) return this.add(null, url).id
      return this.findSite(siteId)?.id ?? (sites.has(siteId) ? this.add(siteId, url).id : null)
    })
    const activeId = active === null ? null : ids[active]
    if (activeId) this.activate(activeId)
    else this.deps.onChange()
  }

  reopen(): void {
    const last = this.closed.at(-1)
    if (!last) return
    this.closed = this.closed.slice(0, -1)
    const { siteId, url } = last
    if (siteId === null) return this.openTemp(url)
    // 그 사이에 다시 연 사이트의 화면을 옛 주소로 바꾸지 않는다.
    if (this.findSite(siteId)) return this.reopen()
    this.deps.onOpenSite(siteId, url)
  }

  activate(tabId: string | null): void {
    if (tabId !== null && !this.findTab(tabId)) return
    const changed = tabId !== this.activeId
    this.activeId = tabId
    this.arrange()
    const shown = this.shownTab()
    if (changed && shown && !this.shownPair()) {
      this.slide(shown, { ...this.bounds, y: this.bounds.y + RISE_PX }, this.bounds, RISE_MS)
    }
    this.deps.onChange()
  }

  close(tabId: string): Promise<boolean> {
    const pending = this.closing.get(tabId)
    if (pending) return pending
    const asking = this.askAndClose(tabId).finally(() => {
      this.closing = without(this.closing, tabId)
    })
    this.closing = new Map([...this.closing, [tabId, asking]])
    return asking
  }

  /** 보고 있는 탭부터 닫는다. */
  async requestCloseAll(): Promise<boolean> {
    while (this.hasTabs()) {
      const { id } = this.findTab(this.activeId) ?? this.list[0]
      if (!(await this.close(id))) return false
    }
    return true
  }

  hasTabs(): boolean {
    return this.list.length > 0
  }

  closeSite(siteId: string): void {
    this.deps.onCloseSite(siteId)
    const tab = this.findSite(siteId)
    if (tab) this.forceClose(tab.id)
    this.closed = this.closed.filter((saved) => saved.siteId !== siteId)
  }

  closeAll(): void {
    this.list.forEach((tab) => this.forceClose(tab.id))
  }

  navigate(action: NavigateAction): void {
    const tab = this.findTab(this.activeId)
    if (!tab) return
    const contents = tab.view.webContents
    if (action === 'reload' || action === 'hard-reload') this.reload(tab, action === 'hard-reload')
    else if (action === 'back') contents.navigationHistory.goBack()
    else if (action === 'forward') contents.navigationHistory.goForward()
    else this.commands.run(contents, tab.siteId, action)
  }

  runCommand(contents: WebContents, siteId: string, command: PageCommand): void {
    this.commands.run(contents, siteId, command)
  }

  find(text: string, step: FindStep): void {
    const tab = this.findTab(this.activeId)
    if (!tab) return
    if (this.findingId !== tab.id) this.clearFound()
    if (!text) return this.clearFound()
    this.findingId = tab.id
    tab.view.webContents.findInPage(text, {
      forward: step !== 'previous',
      // Electron에서는 새 글자를 찾기 시작할 때가 true다.
      findNext: step === 'first'
    })
  }

  stopFind(): void {
    this.clearFound()
    if (!this.overlayOpen) this.focusShown()
  }

  private clearFound(): void {
    const contents = this.findTab(this.findingId)?.view.webContents
    this.findingId = null
    if (contents && !contents.isDestroyed()) contents.stopFindInPage('keepSelection')
  }

  setBounds(bounds: ContentBounds): void {
    const before = this.bounds
    const shown = this.shownTab()
    // 움직이는 중이면 지금 보이는 자리에서 이어 간다.
    const { x, y } = shown?.view.getBounds() ?? before
    this.motion.finish()
    this.bounds = bounds
    const moves = shown !== undefined && !this.shownPair() && slides(before, bounds)
    this.list.forEach((tab) => {
      if (!moves || tab !== shown) tab.view.setBounds(this.boundsOf(tab))
    })
    if (moves) this.slide(shown, { ...before, x, y }, bounds, SLIDE_MS)
    this.announce()
  }

  private slide({ id, view }: Tab, from: ContentBounds, to: ContentBounds, ms: number): void {
    this.motion.run(ms, (progress) => {
      if (this.deps.window.isDestroyed() || !this.findTab(id)) return
      view.setBounds(slideFrame(from, to, progress))
    })
  }

  splitPair(): SplitPair | null {
    return this.pair
  }

  split({ kind, id }: SplitTarget): void {
    const current = this.findTab(this.activeId)
    const other = kind === 'tab' ? this.findTab(id) : this.findSite(id)
    if (!current || !other || current === other) return
    const envOf = (tab: Tab) => ({
      id: tab.id,
      env: describeTab(tab, this.deps.sites(), null, undefined).screenEnv
    })
    this.motion.finish()
    this.pair = pairOf(envOf(current), envOf(other))
    this.panes = null
    // 앞서 나란히 놓았던 탭이 반쪽 너비로 남지 않게 한다.
    this.list.forEach((tab) => tab.view.setBounds(this.bounds))
    this.arrange()
    this.deps.onChange()
  }

  endSplit(tabId: string): void {
    if (!pairHas(this.pair, tabId)) return
    this.pair = null
    this.panes = null
    this.activeId = tabId
    this.list.forEach((tab) => tab.view.setBounds(this.bounds))
    this.arrange()
    this.deps.onChange()
  }

  setPaneBounds(left: ContentBounds, right: ContentBounds): void {
    const isFirst = this.panes === null
    this.panes = { left, right }
    this.list.forEach((tab) => {
      if (pairHas(this.pair, tab.id)) tab.view.setBounds(this.boundsOf(tab))
    })
    if (isFirst) this.showActive()
  }

  /** 지금 나란히 보이는 두 탭. */
  private shownPair(): SplitPair | null {
    return pairHas(this.pair, this.activeId) ? this.pair : null
  }

  private boundsOf({ id }: Tab): ContentBounds {
    if (!this.panes || !pairHas(this.pair, id)) return this.bounds
    return id === this.pair.left ? this.panes.left : this.panes.right
  }

  async captureShown(): Promise<Readonly<Record<string, string>>> {
    const tabs = this.shownTabs()
    if (tabs.length === 0) return {}
    // 창을 열자마자 치는 글자가 사이트 입력칸에 들어가지 않게, 먼저 앱 화면으로 입력을 옮긴다.
    this.deps.window.webContents.focus()
    this.focusTaken = true
    const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), CAPTURE_TIMEOUT_MS))
    const shots = await Promise.all(
      tabs.map(async ({ id, view }) => {
        const image = await Promise.race([view.webContents.capturePage().catch(() => null), late])
        if (!image || image.isEmpty()) return []
        const source = image.toJPEG(CAPTURE_QUALITY).toString('base64')
        return [[id, `data:image/jpeg;base64,${source}`] as const]
      })
    )
    return Object.fromEntries(shots.flat())
  }

  async captureActive(): Promise<string | null> {
    const image = await this.photographActive()
    if (!image) return null
    // 배율이 큰 모니터에서도 찍힌 픽셀을 모두 남긴다.
    const png = image.toPNG({ scaleFactor: Math.max(1, ...image.getScaleFactors()) })
    return `data:image/png;base64,${png.toString('base64')}`
  }

  /** 창을 막 닫았으면 화면이 아직 숨어 있거나 그려지지 않았다. 잠시 뒤에 다시 찍는다. */
  private async photographActive(triesLeft = 5): Promise<NativeImage | null> {
    const shot = this.shownTab()?.view.webContents.capturePage().catch(() => null)
    const image = await Promise.race([shot ?? null, sleep(CAPTURE_TIMEOUT_MS, null)])
    if (image && !image.isEmpty()) return image
    if (triesLeft <= 1) return null
    await sleep(CAPTURE_RETRY_MS)
    return this.photographActive(triesLeft - 1)
  }

  setOverlayOpen(open: boolean): void {
    const taken = this.focusTaken
    this.focusTaken = false
    if (open !== this.overlayOpen) {
      this.overlayOpen = open
      this.arrange()
    } else if (!open && taken) {
      // 화면을 숨기기 전에 닫았다. 옮긴 입력을 사이트 화면에 돌려준다.
      this.focusShown()
    }
  }

  refreshPopups(): void {
    this.popups.refreshTitles()
  }

  /** 창이 열리는 중에도 true다. 그 사이의 단축키가 뒤의 탭에 닿으면 안 된다. */
  isOverlayOpen(): boolean {
    return this.overlayOpen || this.focusTaken
  }

  requestClosePanelPopups(): Promise<boolean> {
    return this.popups.requestCloseAll(CHAT_ID)
  }

  siteOf(contents: SiteContents): string | null {
    const tab = this.list.find(({ view }) => view.webContents === contents)
    return (tab ?? this.popups.find(contents))?.siteId ?? null
  }

  isShown(contents: SiteContents): boolean {
    return this.shownTabs().some(({ view }) => view.webContents === contents)
  }

  attachPanel(contents: WebContents, siteId: string): () => void {
    this.panelAttached = true
    this.usedSites = new Set([...this.usedSites, siteId])
    this.popups.watchDownloads(contents.session)
    this.popups.attach(contents, { tabId: CHAT_ID, siteId, linksInTab: true })
    return () => {
      this.panelAttached = false
      this.popups.closeAll(CHAT_ID)
    }
  }

  clearSiteData(siteId: string): Promise<void> {
    return clearPartition(siteId)
  }

  async flushCookies(): Promise<void> {
    const partitions = [...this.usedSites].map((id) => session.fromPartition(partitionFor(id)))
    await Promise.all(partitions.map((partition) => partition.cookies.flushStore()))
  }

  private findTab(tabId: string | null): Tab | undefined {
    return this.list.find((tab) => tab.id === tabId)
  }

  private findSite(siteId: string): Tab | undefined {
    return this.list.find((tab) => tab.siteId === siteId)
  }

  /** 열지 못한 주소가 기록에 남지 않았으면 새로고침으로는 다시 열 수 없다. */
  private reload({ id, view }: Tab, ignoreCache: boolean): void {
    const contents = view.webContents
    const failedUrl = this.failures.get(id)?.url
    if (failedUrl && failedUrl !== contents.getURL()) load(contents, failedUrl)
    else if (ignoreCache) contents.reloadIgnoringCache()
    else contents.reload()
  }

  private setFailure(tabId: string, failure: LoadFailure | null): void {
    if (!this.findTab(tabId) || (failure === null && !this.failures.has(tabId))) return
    const others = without(this.failures, tabId)
    this.failures = failure ? new Map([...others, [tabId, failure]]) : others
    if (this.activeId === tabId || pairHas(this.shownPair(), tabId)) this.showActive()
    if (this.activeId === tabId) {
      // 다른 창에서 입력하는 중이면 포커스를 가져오지 않는다.
      if (!this.deps.window.isDestroyed() && this.deps.window.isFocused()) this.focusShown()
    }
    this.deps.onChange()
  }

  /** 팝업부터 닫는다. 탭을 먼저 닫으면 남겠다고 한 팝업이 띄운 화면을 잃는다. */
  private async askAndClose(tabId: string): Promise<boolean> {
    if (!(await this.popups.requestCloseAll(tabId))) return false
    const contents = this.findTab(tabId)?.view.webContents
    if (!contents) return true
    return askToClose(contents, {
      close: () => contents.close({ waitForBeforeUnload: true }),
      force: () => this.forceClose(tabId)
    })
  }

  private forceClose(tabId: string): void {
    const tab = this.detach(tabId)
    if (!tab) return
    tab.view.webContents.close()
    this.deps.onChange()
  }

  private showMainWindow(): void {
    const { window } = this.deps
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.focus()
  }

  private add(siteId: string | null, startUrl: string): Tab {
    const id = randomUUID()
    const view = new WebContentsView({ webPreferences: sitePreferences(siteId, id) })
    const contents = view.webContents
    const tab: Tab = { id, siteId, view, startUrl }
    view.setVisible(false)
    view.setBounds(this.bounds)
    this.deps.protect(contents.session, siteId)
    this.popups.watchDownloads(contents.session)
    this.popups.attach(contents, { tabId: id, siteId })
    // close()로 닫았거나 페이지가 스스로 닫힌 경우(window.close). 강제로 닫았으면 이미 목록에 없다.
    const onDestroyed = (): void => {
      if (this.detach(id)) this.deps.onChange()
    }
    watch(tab, this.deps, {
      onDestroyed,
      onMail: this.openMail,
      onFailure: (failure) => this.setFailure(id, failure),
      // 닫을지 묻는 화면이 어느 것인지 보이게 한다.
      onAskLeave: () => {
        if (this.closing.has(id) && this.activeId !== id) this.activate(id)
      }
    })
    const remember = (url: string): void => {
      this.lastUrls = new Map([...this.lastUrls, [id, url]])
    }
    contents.on('did-navigate', (_event, url) => remember(url))
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) remember(url)
    })
    // 나란히 보는 다른 칸을 누르면 주소창과 계정이 그 탭을 따라간다.
    const isOtherPane = (): boolean => this.activeId !== id && pairHas(this.shownPair(), id)
    contents.on('before-mouse-event', (_event, { type }) => {
      if (type !== 'mouseDown' || !isOtherPane()) return
      this.activeId = id
      contents.focus()
      this.announce()
      this.deps.onChange()
    })
    // 화면을 불러오면 포커스를 가져간다. 누르지 않은 칸에 글자가 들어가지 않게 돌려놓는다.
    contents.on('focus', () => {
      if (isOtherPane()) setImmediate(() => isOtherPane() && contents.isFocused() && this.focusShown())
    })
    contents.on('found-in-page', (_event, { matches, activeMatchOrdinal, finalUpdate }) => {
      if (finalUpdate && this.activeId === id) {
        this.deps.onFound({ matches, active: activeMatchOrdinal })
      }
    })
    if (siteId !== null) this.usedSites = new Set([...this.usedSites, siteId])
    this.list = [...this.list, tab]
    this.deps.window.contentView.addChildView(view)
    // 새 화면이 버튼과 채팅 창을 덮지 않게 다시 올린다.
    this.announce()
    load(contents, startUrl)
    return tab
  }

  /** 목록과 창에서 빼고 팝업을 닫는다. 활성 탭이었으면 activeAfterClose가 고른 곳으로 옮긴다. */
  private detach(tabId: string): Tab | undefined {
    const { window } = this.deps
    const tab = this.findTab(tabId)
    if (!tab) return undefined
    const { tabs } = sessionOf([{ id: tabId, siteId: tab.siteId, url: this.lastUrls.get(tabId) ?? tab.startUrl }], null)
    this.lastUrls = without(this.lastUrls, tabId)
    this.closed = [...this.closed, ...tabs].slice(-MAX_CLOSED)
    const before = this.list
    this.list = before.filter((other) => other !== tab)
    this.failures = without(this.failures, tabId)
    this.tabIcons = without(this.tabIcons, tabId)
    this.popups.closeAll(tabId)
    if (!window.isDestroyed()) window.contentView.removeChildView(tab.view)
    const wasActive = this.activeId === tabId
    if (wasActive) {
      this.activeId = pairHas(this.pair, tabId)
        ? otherOf(this.pair, tabId)
        : activeAfterClose(before, this.deps.sites(), tabId)
    }
    if (pairHas(this.pair, tabId)) {
      this.pair = null
      this.panes = null
      this.list.forEach((other) => other.view.setBounds(this.bounds))
    }
    if (wasActive) this.arrange()
    return tab
  }

  /** 활성 탭만 보인다. 키보드 입력도 보이는 쪽으로 옮긴다. */
  private arrange(): void {
    if (this.deps.window.isDestroyed()) return
    this.showActive()
    this.announce()
    this.focusShown()
  }

  private announce(): void {
    this.deps.onArrange({
      bounds: this.bounds,
      overlayOpen: this.overlayOpen,
      activeSiteId: this.findTab(this.activeId)?.siteId ?? null
    })
  }

  /** 사이트 화면은 앱 화면 위에 그려지므로, 창이나 오류를 보여 주는 동안에는 숨긴다. */
  private shownTab(): Tab | undefined {
    const tab = this.overlayOpen ? undefined : this.findTab(this.activeId)
    return tab && !this.failures.has(tab.id) ? tab : undefined
  }

  private showActive(): void {
    const shown = this.shownTabs()
    this.list.forEach((tab) => tab.view.setVisible(shown.includes(tab)))
  }

  private shownTabs(): readonly Tab[] {
    const pair = this.shownPair()
    if (!pair) {
      const tab = this.shownTab()
      return tab ? [tab] : []
    }
    if (this.overlayOpen || !this.panes) return []
    return this.list.filter(({ id }) => pairHas(pair, id) && !this.failures.has(id))
  }

  private focusShown(): void {
    const target = this.shownTab()?.view.webContents ?? this.deps.window.webContents
    target.focus()
  }
}

export function createViewManager(deps: ViewManagerDeps): ViewManager {
  return new SiteViews(deps)
}
