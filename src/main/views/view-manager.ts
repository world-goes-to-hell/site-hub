import { randomUUID } from 'node:crypto'
import { session, systemPreferences, WebContentsView, type BaseWindow, type WebContents } from 'electron'
import type { ContentBounds, FindStep, TabDragStep, TabState } from '../../shared/ipc-shell'
import { RISE_MS, RISE_PX, SLIDE_MS, slideFrame, slides } from '../../shared/motion'
import { otherOf, pairHas, pairOf, type SplitPair, type SplitTarget } from '../../shared/split-view'
import { activeAfterClose, moveInBar, placeBefore } from '../../shared/tab-bar'
import { sessionOf, type SavedTab, type TabSession } from '../../shared/tab-session'
import type { Site } from '../../shared/types'
import { parseWebUrl } from '../../shared/url-match'
import type { SiteContents, SiteTab } from '../autofill/controller'
import { bindShortcuts } from '../shortcuts'
import { CHAT_ID } from './chat-dock'
import { askToClose } from './closing'
import { createMotion } from './motion'
import { createRateLimit } from './navigation-policy'
import { createPageCommands, type PageCommand } from './page-commands'
import { Popups, type MovedPopup, type TabKeys } from './popups'
import {
  clearPartition,
  partitionFor,
  sitePreferences,
  watchContents,
  type LoadFailure
} from './site-contents'
import { photographPage, photographViews } from './tab-capture'
import { createAccountSpaces, isAccountSpace, type PickedAccount } from './tab-profile'
import {
  describeTab,
  followTab,
  tabWatcher,
  type Tab,
  type TabHooks,
  type TabIcon
} from './tab-state'
import { TabWindows } from './tab-windows'
import type { ViewManager, ViewManagerDeps } from './view-manager-types'
import { watchWindowDrag } from './window-drag'

export type { ViewManager, ViewManagerDeps } from './view-manager-types'

/** 다시 열 수 있는 닫은 탭의 수. */
const MAX_CLOSED = 20

/** 페이지가 메일 프로그램을 계속 띄우지 못하게 한다. */
const MAIL_INTERVAL_MS = 2000

function load(contents: WebContents, url: string): void {
  // 실패는 did-fail-load에서 알린다.
  contents.loadURL(url).catch(() => undefined)
}

function without<T>(map: ReadonlyMap<string, T>, removed: string): ReadonlyMap<string, T> {
  return new Map([...map].filter(([id]) => id !== removed))
}

class SiteViews implements ViewManager {
  private readonly spaces = createAccountSpaces()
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

  /** 탭을 모두 닫으며 하나씩 묻는 중이다. */
  private closingAll = false

  private readonly motion = createMotion(
    () => systemPreferences.getAnimationSettings().prefersReducedMotion
  )
  private readonly commands: ReturnType<typeof createPageCommands>
  private readonly popups: Popups
  private readonly windows: TabWindows
  /** 찾는 글자를 표시해 둔 탭. */
  private findingId: string | null = null
  private readonly allowMail = createRateLimit(MAIL_INTERVAL_MS)
  readonly openMail = (url: string): void => {
    if (this.allowMail()) setImmediate(() => this.deps.onOpenExternal(url))
  }

  constructor(private readonly deps: ViewManagerDeps) {
    this.commands = createPageCommands(
      { ...deps.zoom, changed: () => deps.onChange() },
      (notice) => deps.onNotice(notice)
    )
    this.windows = new TabWindows(() => deps.sites())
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
      onOpened: (id, window) => this.watchDrag(id, window),
      onMoved: (popup) => this.receive(popup),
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
    return tab ? this.siteTab(tab) : null
  }

  tabOf(contents: SiteContents): SiteTab | null {
    const tab = this.list.find(({ view }) => view.webContents === contents)
    if (tab) return this.siteTab(tab)
    const popup = this.popups.find(contents)
    const parent = popup && this.findTab(popup.tabId)
    if (!parent) return null
    return { id: popup.id, siteId: popup.siteId, contents, parent: this.siteTab(parent) }
  }

  private siteTab({ id, siteId, spaceId, view }: Tab): SiteTab {
    const profile = this.spaces.profileOf(spaceId)
    const tab = { id, siteId, contents: view.webContents }
    return profile ? { ...tab, accountId: profile.accountId } : tab
  }

  openAccount(site: Site, account: PickedAccount | null): void {
    const spaceId = this.spaces.open(site.id, account)
    const opened = this.list.find((tab) => tab.spaceId === spaceId && !tab.fromPopup)
    this.activate((opened ?? this.add(site.id, site.url, spaceId)).id)
  }

  loadInAccountTab(siteId: string, url: string): boolean {
    const tab = this.findTab(this.activeId)
    if (tab?.siteId !== siteId || !isAccountSpace(tab.spaceId)) return false
    load(tab.view.webContents, url)
    return true
  }

  closeAccount(accountId: string): void {
    const spaces = this.spaces.takeAccount(accountId)
    this.list.filter((tab) => spaces.includes(tab.spaceId)).forEach((tab) => this.forceClose(tab.id))
    // 지우지 못해도 메모리에만 있어 앱을 끄면 사라진다.
    spaces.forEach((space) => void clearPartition(space).catch(() => undefined))
  }

  goHome(): void {
    const tab = this.findTab(this.activeId)
    const site = this.deps.sites().find(({ id }) => id === tab?.siteId)
    if (tab && site) load(tab.view.webContents, site.url)
  }

  isAccountScreen(contents: SiteContents): boolean {
    const screen =
      this.list.find(({ view }) => view.webContents === contents) ?? this.popups.find(contents)
    return screen !== undefined && this.spaces.profileOf(screen.spaceId) !== null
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

  enterTemp(url: string): void {
    const tab = this.findTab(this.activeId)
    // 사이트의 탭에서 열면 그 사이트의 로그인 공간에 다른 사이트가 섞인다.
    if (tab?.siteId !== null) return this.openTemp(url)
    load(tab.view.webContents, url)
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
    const target = this.findTab(tabId)
    if (tabId !== null && !target) return
    if (target?.detached) return this.windows.focus(target.id)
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
    this.closingAll = true
    try {
      while (this.hasTabs()) {
        const { id } = this.findTab(this.activeId) ?? this.list[0]
        if (!(await this.close(id))) return false
      }
      return true
    } finally {
      this.closingAll = false
    }
  }

  hasTabs(): boolean {
    return this.list.length > 0
  }

  closeSite(siteId: string): void {
    this.deps.onCloseSite(siteId)
    this.list.filter((tab) => tab.siteId === siteId).forEach((tab) => this.forceClose(tab.id))
    this.closed = this.closed.filter((saved) => saved.siteId !== siteId)
  }

  closeAll(): void {
    this.list.forEach((tab) => this.forceClose(tab.id))
  }

  navigate(action: PageCommand): void {
    const tab = this.findTab(this.activeId)
    if (tab) this.runPage(tab, action)
  }

  private runPage(tab: Tab, action: PageCommand): void {
    if (action === 'reload' || action === 'hard-reload') this.reload(tab, action === 'hard-reload')
    else this.commands.run(tab.view.webContents, tab.siteId, action)
  }

  moveTab(step: -1 | 1): void {
    if (this.activeId === null) return
    const moved = moveInBar(this.list, this.deps.sites(), this.activeId, step)
    if (moved === this.list) return
    this.list = moved
    this.deps.onChange()
  }

  drag(tabId: string, step: TabDragStep): void {
    if (step === 'tear') return this.tearOff(tabId)
    if (step === 'move') return this.windows.follow(tabId)
    const tab = this.findTab(tabId)
    if (!tab) return
    if (!tab.detached) this.showMainWindow()
    this.activate(tabId)
  }

  place(id: string, before: string | null): void {
    this.popups.moveToTab(id)
    const tab = this.findTab(id)
    if (tab?.detached) this.dock(tab)
    const placed = placeBefore(this.list, id, before)
    if (placed === this.list) return
    this.list = placed
    this.deps.onChange()
  }

  /** 끄는 동안 앱 화면이 마우스를 놓치지 않게 입력은 옮기지 않는다. 놓을 때 옮긴다. */
  private tearOff(tabId: string): void {
    const tab = this.findTab(tabId)
    if (!tab || tab.detached || this.closing.has(tabId)) return
    this.motion.finish()
    if (this.findingId === tabId) this.clearFound()
    const before = this.list
    this.setDetached(tabId, true)
    this.leaveScreen(tabId, before)
    this.deps.window.contentView.removeChildView(tab.view)
    const window = this.windows.open(tab, this.bounds, () => this.closeWindow(tabId))
    this.watchDrag(tabId, window)
    this.showActive()
    this.announce()
    this.deps.onChange()
  }

  /** 앱을 끌 때는 모든 창이 함께 닫힌다. 머무르기를 고르면 남도록 하나씩 묻는 쪽에 맡긴다. */
  private closeWindow(tabId: string): void {
    setImmediate(() => {
      if (!this.closingAll) void this.close(tabId)
    })
  }

  /** 떼어 낸 화면을 앱 창으로 가져와 보여 준다. */
  private dock({ id, view }: Tab): void {
    const emptied = this.windows.take(id)
    this.setDetached(id, false)
    view.setVisible(false)
    view.setBounds(this.bounds)
    this.deps.window.contentView.addChildView(view)
    this.activeId = id
    this.showActive()
    this.announce()
    emptied?.destroy()
    this.deps.onChange()
  }

  private setDetached(id: string, detached: boolean): void {
    this.list = this.list.map((tab) => (tab.id === id ? { ...tab, detached } : tab))
  }

  private watchDrag(id: string, window: BaseWindow): void {
    const canDrop = (): boolean => !this.isOverlayOpen()
    watchWindowDrag(window, this.deps.window, canDrop, (at) =>
      this.deps.onTabDrop(at && { id, ...at })
    )
  }

  private keysOf(id: string): TabKeys {
    return this.windows.keysFor(id, this.deps.onShortcut, {
      search: () => {
        this.showMainWindow()
        this.deps.onShortcut('search')
      },
      close: () => void this.close(id),
      page: (command) => {
        const tab = this.findTab(id)
        if (tab) this.runPage(tab, command)
      }
    })
  }

  /** 앱 창에 있는 탭. 자리와 보이는 상태를 함께 맞춘다. */
  private docked(): readonly Tab[] {
    return this.list.filter(({ detached }) => !detached)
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
    this.docked().forEach((tab) => {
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
    if (other.detached) {
      this.dock(other)
      this.activeId = current.id
    }
    const envOf = (tab: Tab) => ({
      id: tab.id,
      env: describeTab(tab, this.deps.sites(), null, undefined).screenEnv
    })
    this.motion.finish()
    this.pair = pairOf(envOf(current), envOf(other))
    this.panes = null
    // 앞서 나란히 놓았던 탭이 반쪽 너비로 남지 않게 한다.
    this.docked().forEach((tab) => tab.view.setBounds(this.bounds))
    this.arrange()
    this.deps.onChange()
  }

  endSplit(tabId: string): void {
    if (!pairHas(this.pair, tabId)) return
    this.pair = null
    this.panes = null
    this.activeId = tabId
    this.docked().forEach((tab) => tab.view.setBounds(this.bounds))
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
    return photographViews(tabs)
  }

  captureActive(): Promise<string | null> {
    return photographPage(() => this.shownTab()?.view.webContents)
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
    this.windows.refreshTitles()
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

  isWatched(contents: SiteContents): boolean {
    const torn = this.docked().length < this.list.length && this.windows.isFocused(contents)
    const { window } = this.deps
    if (torn || window.isDestroyed() || !window.isFocused()) return torn
    return this.shownTabs().some(({ view }) => view.webContents === contents)
  }

  attachPanel(contents: WebContents, siteId: string): () => void {
    this.panelAttached = true
    this.usedSites = new Set([...this.usedSites, siteId])
    this.popups.watchDownloads(contents.session)
    this.popups.attach(contents, { tabId: CHAT_ID, siteId, spaceId: CHAT_ID, linksInTab: true })
    return () => {
      this.panelAttached = false
      this.popups.closeAll(CHAT_ID)
    }
  }

  async clearSiteData(siteId: string): Promise<void> {
    const partitions = [partitionFor(siteId), ...this.spaces.takeSite(siteId)]
    await Promise.all(partitions.map(clearPartition))
  }

  async flushCookies(): Promise<void> {
    const partitions = [...this.usedSites].map((id) => session.fromPartition(partitionFor(id)))
    await Promise.all(partitions.map((partition) => partition.cookies.flushStore()))
  }

  private findTab(tabId: string | null): Tab | undefined {
    return this.list.find((tab) => tab.id === tabId)
  }

  /** 사이트의 원래 탭. */
  private findSite(siteId: string): Tab | undefined {
    return this.list.find(
      (tab) => tab.siteId === siteId && !tab.fromPopup && !isAccountSpace(tab.spaceId)
    )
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
    // 떼어 낸 창을 닫으면 화면도 함께 닫힌다.
    const contents = this.findTab(tabId)?.view.webContents
    if (!this.detach(tabId)) return
    if (contents && !contents.isDestroyed()) contents.close()
    this.deps.onChange()
  }

  private showMainWindow(): void {
    const { window } = this.deps
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.focus()
  }

  private add(siteId: string | null, startUrl: string, space?: string): Tab {
    const id = randomUUID()
    const spaceId = space ?? id
    const view = new WebContentsView({ webPreferences: sitePreferences(siteId, spaceId) })
    const contents = view.webContents
    const account = this.spaces.profileOf(spaceId)?.label
    const tab: Tab = { id, siteId, spaceId, account, fromPopup: false, view, startUrl }
    this.deps.protect(contents.session, siteId, isAccountSpace(spaceId))
    this.popups.watchDownloads(contents.session)
    this.popups.attach(contents, { tabId: id, siteId, spaceId })
    const hooks = this.hooksOf(id)
    watchContents(contents, tabWatcher(tab, this.deps, hooks))
    const { run, handles } = this.keysOf(id)
    bindShortcuts(contents, run, { pageKeys: true, handles })
    this.enroll(tab, hooks)
    load(contents, startUrl)
    return tab
  }

  /** 새 창에서 떼어 냈거나 탭으로 연 화면을 띄운 탭의 옆에 놓는다. 화면은 다시 열지 않는다. */
  private receive({ handOver, inBackground, ...moved }: MovedPopup): void {
    const { id, spaceId, openerId } = moved
    const account = this.spaces.profileOf(spaceId)?.label
    const tab: Tab = { ...moved, account, fromPopup: true }
    const hooks = this.hooksOf(id)
    handOver(tabWatcher(tab, this.deps, hooks), this.keysOf(id))
    this.enroll(tab, hooks, openerId)
    if (inBackground) return this.deps.onChange()
    this.showMainWindow()
    this.activate(id)
  }

  private hooksOf(id: string): TabHooks {
    // close()로 닫았거나 페이지가 스스로 닫힌 경우(window.close). 강제로 닫았으면 이미 목록에 없다.
    const onDestroyed = (): void => {
      if (this.detach(id)) this.deps.onChange()
    }
    return {
      onDestroyed,
      onMail: this.openMail,
      onFailure: (failure) => this.setFailure(id, failure),
      // 닫을지 묻는 화면이 어느 것인지 보이게 한다.
      onAskLeave: () => {
        if (this.closing.has(id) && this.activeId !== id) this.activate(id)
      }
    }
  }

  /** 탭의 화면에 거는 처리를 걸고 창과 목록에 넣는다. openerId가 있으면 그 탭의 오른쪽에 넣는다. */
  private enroll(tab: Tab, hooks: TabHooks, openerId?: string): void {
    const { id, siteId, view, startUrl } = tab
    const contents = view.webContents
    view.setVisible(false)
    view.setBounds(this.bounds)
    followTab(contents, this.deps, hooks)
    const remember = (url: string): void => {
      this.lastUrls = new Map([...this.lastUrls, [id, url]])
    }
    remember(startUrl)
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
    const at = this.list.findIndex((other) => other.id === openerId)
    this.list = at < 0 ? [...this.list, tab] : this.list.toSpliced(at + 1, 0, tab)
    this.deps.window.contentView.addChildView(view)
    // 새 화면이 버튼과 채팅 창을 덮지 않게 다시 올린다.
    this.announce()
  }

  /** 목록과 창에서 빼고 팝업을 닫는다. 활성 탭이었으면 activeAfterClose가 고른 곳으로 옮긴다. */
  private detach(tabId: string): Tab | undefined {
    const { window } = this.deps
    const tab = this.findTab(tabId)
    if (!tab) return undefined
    const url = this.lastUrls.get(tabId) ?? tab.startUrl
    const { tabs } = sessionOf([{ ...tab, url }], null)
    this.lastUrls = without(this.lastUrls, tabId)
    this.closed = [...this.closed, ...tabs].slice(-MAX_CLOSED)
    const before = this.list
    this.list = before.filter((other) => other !== tab)
    this.failures = without(this.failures, tabId)
    this.tabIcons = without(this.tabIcons, tabId)
    if (tab.detached) this.windows.take(tabId)?.destroy()
    else if (!window.isDestroyed()) window.contentView.removeChildView(tab.view)
    this.popups.closeAll(tabId)
    if (this.leaveScreen(tabId, before)) this.arrange()
    return tab
  }

  private openerOf(tabId: string, tabs: readonly Tab[]): string | undefined {
    const openerId = tabs.find(({ id }) => id === tabId)?.openerId
    return this.docked().find(({ id }) => id === openerId)?.id
  }

  /** 앱 창에서 빠진 탭을 보고 있었으면 보여 줄 탭을 고르고, 나란히 보기를 끝낸다. before는 빠지기 전의 목록이다. */
  private leaveScreen(tabId: string, before: readonly Tab[]): boolean {
    const wasActive = this.activeId === tabId
    if (wasActive) {
      this.activeId = pairHas(this.pair, tabId)
        ? otherOf(this.pair, tabId)
        : (this.openerOf(tabId, before) ?? activeAfterClose(before, this.deps.sites(), tabId))
    }
    if (pairHas(this.pair, tabId)) {
      this.pair = null
      this.panes = null
      this.docked().forEach((other) => other.view.setBounds(this.bounds))
    }
    return wasActive
  }

  /** 활성 탭만 보인다. 키보드 입력도 보이는 쪽으로 옮긴다. */
  private arrange(): void {
    if (this.deps.window.isDestroyed()) return
    this.showActive()
    this.announce()
    this.focusShown()
  }

  private announce(): void {
    const active = this.findTab(this.activeId)
    // 채팅 사이트를 다른 계정으로 보는 중에는 내 계정의 빠른 채팅을 가리지 않는다.
    // 그 사이트가 새 탭으로 띄운 화면도 채팅이 아니다.
    const own = active && !active.fromPopup && !isAccountSpace(active.spaceId) ? active.siteId : null
    this.deps.onArrange({ bounds: this.bounds, overlayOpen: this.overlayOpen, activeSiteId: own })
  }

  /** 사이트 화면은 앱 화면 위에 그려지므로, 창이나 오류를 보여 주는 동안에는 숨긴다. */
  private shownTab(): Tab | undefined {
    const tab = this.overlayOpen ? undefined : this.findTab(this.activeId)
    return tab && !this.failures.has(tab.id) ? tab : undefined
  }

  private showActive(): void {
    const shown = this.shownTabs()
    this.docked().forEach((tab) => tab.view.setVisible(shown.includes(tab)))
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
    // 떼어 낸 창에서 쓰는 중이면 입력을 앱 창으로 가져오지 않는다.
    if (this.windows.hasFocus()) return
    const target = this.shownTab()?.view.webContents ?? this.deps.window.webContents
    target.focus()
  }
}

export function createViewManager(deps: ViewManagerDeps): ViewManager {
  return new SiteViews(deps)
}
