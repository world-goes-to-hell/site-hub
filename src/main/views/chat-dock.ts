import { join } from 'node:path'
import { app, ipcMain, systemPreferences, WebContentsView } from 'electron'
import type { BrowserWindow, Session, WebContents } from 'electron'
import {
  chatAnchor,
  chatLayout,
  chatVisibility,
  DEFAULT_CHAT_SIZE,
  DEFAULT_CHAT_SPOT,
  moveChatButton,
  parseChatMove,
  parseChatResize,
  resizeChat,
  retryDelay,
  type ChatLayout,
  type ChatSize,
  type ChatSpot
} from '../../shared/chat'
import { CHAT_CHANNEL, type ChatState, type ChatSwirl } from '../../shared/ipc-chat'
import type { ContentBounds } from '../../shared/ipc-shell'
import { SWIRL_FADE_MS, SWIRL_IN_MS, SWIRL_OUT_MS, type SwirlKind } from '../../shared/swirl'
import type { Site } from '../../shared/types'
import { unreadFromTitle, type SiteUnread } from '../../shared/unread'
import type { SiteContents, SiteTab } from '../autofill/controller'
import { bindShortcuts, isPageCommand } from '../shortcuts'
import { askToClose } from './closing'
import { createMotion } from './motion'
import { decidePanelOpen } from './navigation-policy'
import type { PageCommand } from './page-commands'
import { sitePreferences, watchContents, webUrlOf } from './site-contents'

/** 채팅 화면의 id. 탭의 id(UUID)와 겹치지 않는다. */
export const CHAT_ID = 'chat'

/** 사이트 화면이 놓일 자리와, 버튼을 숨길지 정하는 상태. */
export interface ViewPlace {
  readonly bounds: ContentBounds
  readonly overlayOpen: boolean
  readonly activeSiteId: string | null
}

export interface ChatDockDeps {
  readonly window: BrowserWindow
  sites(): readonly Site[]
  /** 빠른 채팅으로 고른 사이트. 사용 안 함이면 null. */
  chatSiteId(): string | null
  /** 저장해 둔 창 크기. 바꾼 적이 없으면 null. */
  chatSize(): ChatSize | null
  saveChatSize(size: ChatSize): void
  /** 저장해 둔 버튼 자리. 옮긴 적이 없으면 null. */
  chatSpot(): ChatSpot | null
  saveChatSpot(spot: ChatSpot): void
  protect(session: Session, siteId: string): void
  /** 새 창과 내려받기를 탭과 같은 규칙으로 처리한다. 돌려받은 함수는 그 팝업을 닫는다. */
  attach(contents: WebContents, siteId: string): () => void
  openTemp(url: string): void
  openSite(siteId: string, url?: string): void
  onNavigated(screenId: string, url: string, sameDocument: boolean): void
  onMail(url: string): void
  onSearch(): void
  runCommand(contents: WebContents, siteId: string, command: PageCommand): void
  /** 창을 닫은 뒤 입력을 보던 화면에 돌려준다. */
  restoreFocus(): void
  /** 창의 팝업을 나가도 되는지 물으며 닫는다. */
  requestClosePopups(): Promise<boolean>
  /** 채팅 화면의 안 읽은 수가 바뀌었다. */
  onUnread(): void
}

export interface ChatDock {
  /** 설정이나 사이트가 바뀐 뒤에 부른다. */
  sync(): void
  arrange(place: ViewPlace): void
  tabOf(contents: SiteContents): SiteTab | null
  /** 채팅 화면의 사이트와 안 읽은 수. 화면이 없으면 null. */
  unreadCount(): SiteUnread | null
  /** 사이트를 지우거나 옮기기 전에 화면을 닫는다. */
  closeSite(siteId: string): void
  /** 채팅 화면이 지금 창에 보인다. */
  isShown(contents: SiteContents): boolean
  /** 창이 닫혀 있으면 연다. */
  reveal(): void
  /** 채팅 화면을 열어 둔 상태다. */
  isOpened(): boolean
  /** 앱을 끝내기 전에 묻는다. 머무르기를 고르면 false다. */
  requestClose(): Promise<boolean>
  destroy(): void
}

interface Views {
  readonly siteId: string
  readonly url: string
  readonly page: WebContentsView
  /** 화면이 스스로 닫히면 view.webContents로는 읽을 수 없어 따로 둔다. */
  readonly contents: WebContents
  readonly button: WebContentsView
  readonly frame: WebContentsView
  /** 여닫는 동안에만 창을 대신해 보이는 투명한 화면. */
  readonly swirl: WebContentsView
  closePopups(): void
}

type Part = 'button' | 'frame' | 'swirl'

const RADIUS: Readonly<Record<Part, number>> = { button: 28, frame: 12, swirl: 0 }

/** 소용돌이 화면이 답하지 않으면 이만큼 더 기다리고 넘어간다. */
const SWIRL_SLACK_MS = 400
/** 창을 찍는 데 이보다 오래 걸리면 지난 그림을 쓴다. */
const SHOT_WAIT_MS = 150

/** 창을 찍은 그림. 크기가 같을 때만 다시 쓴다. */
interface Shot extends Pick<ChatSwirl, 'frameShot' | 'pageShot'> {
  readonly size: ChatSize
}

async function shoot(contents: WebContents): Promise<Uint8Array<ArrayBuffer> | null> {
  if (contents.isDestroyed()) return null
  const image = await contents.capturePage()
  return image.isEmpty() ? null : Uint8Array.from(image.toJPEG(90))
}

const isReduced = (): boolean => systemPreferences.getAnimationSettings().prefersReducedMotion

/** 버튼과 창 틀은 앱의 화면이다. 다른 곳으로 이동하거나 새 창을 열지 않는다. */
function createPartView(part: Part): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      preload: join(__dirname, '../preload/chat.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  const contents = view.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => event.preventDefault())
  view.setBorderRadius(RADIUS[part])
  if (part === 'swirl') view.setBackgroundColor('#00000000')
  view.setVisible(false)
  const query = { part: part === 'button' ? 'fab' : part }
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const loading =
    !app.isPackaged && devUrl
      ? contents.loadURL(`${devUrl}/chat.html?part=${query.part}`)
      : contents.loadFile(join(__dirname, '../renderer/chat.html'), { query })
  loading.catch(() => undefined)
  return view
}

const samePlace = (a: ContentBounds, b: ContentBounds): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

class Dock implements ChatDock {
  private readonly motion = createMotion(isReduced)
  /** 닫은 창이 말려 들어가는 중이라 아직 보인다. */
  private leaving = false
  /** 소용돌이가 실제 창 위에 겹쳐 있거나(over) 창을 대신한다(instead). */
  private cover: 'over' | 'instead' | null = null
  /** 지금 단계의 번호. 지난 단계의 답을 가려낸다. */
  private swirlId = 0
  /** 소용돌이가 시작할 때 창이 놓일 자리. */
  private swirlHome: ContentBounds | null = null
  /** 마지막으로 닫을 때 찍은 창. */
  private shot: Shot | null = null
  private views: Views | null = null
  private open = false
  private unread = 0
  private error: string | null = null
  private attempt = 0
  private retry: NodeJS.Timeout | null = null
  private size: ChatSize
  /** 테두리를 끄는 동안, 끌기 전의 크기. */
  private resizeFrom: ChatSize | null = null
  private spot: ChatSpot
  /** 버튼을 끄는 동안, 끌기 전의 자리. 그동안 창은 숨긴다. */
  private moveFrom: ChatSpot | null = null
  private place: ViewPlace = {
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    overlayOpen: false,
    activeSiteId: null
  }

  constructor(private readonly deps: ChatDockDeps) {
    this.size = deps.chatSize() ?? DEFAULT_CHAT_SIZE
    this.spot = deps.chatSpot() ?? DEFAULT_CHAT_SPOT
    ipcMain.on(CHAT_CHANNEL.ready, ({ sender }) => this.fromPart(sender) && this.publish())
    ipcMain.on(CHAT_CHANNEL.toggle, ({ sender }) => this.fromPart(sender) && this.toggle())
    ipcMain.on(CHAT_CHANNEL.openInTab, ({ sender }) => this.fromPart(sender) && this.openInTab())
    ipcMain.on(CHAT_CHANNEL.move, ({ sender }, move) => this.fromPart(sender) && this.move(move))
    ipcMain.on(CHAT_CHANNEL.resize, ({ sender }, move) => this.fromPart(sender) && this.resize(move))
    ipcMain.on(CHAT_CHANNEL.swirled, ({ sender }, id) => {
      if (this.fromPart(sender) && id === this.swirlId) this.motion.finish()
    })
    ipcMain.on(CHAT_CHANNEL.resetSize, ({ sender }) => this.fromPart(sender) && this.resetSize())
  }

  sync(): void {
    const id = this.deps.chatSiteId()
    const site = this.deps.sites().find((candidate) => candidate.id === id)
    if (this.views && (this.views.siteId !== site?.id || this.views.url !== site.url)) {
      this.destroy()
    }
    // 탭의 제목이 바뀔 때마다 불리므로, 새로 만들었을 때만 다시 놓는다.
    if (site && !this.views && !this.deps.window.isDestroyed()) {
      this.create(site)
      this.render()
    }
    this.publish()
  }

  arrange(place: ViewPlace): void {
    this.place = place
    this.render()
  }

  tabOf(contents: SiteContents): SiteTab | null {
    const { views } = this
    if (!views || views.contents !== contents) return null
    return { id: CHAT_ID, siteId: views.siteId, contents, fillOnly: true }
  }

  closeSite(siteId: string): void {
    if (this.views?.siteId === siteId) this.destroy()
  }

  unreadCount(): SiteUnread | null {
    const { views, unread, error } = this
    if (!views) return null
    // 열지 못했거나 불러오는 중의 0은 읽은 것이 아니라 아직 모르는 것이다.
    const { contents } = views
    const unknown = error !== null || contents.isDestroyed() || contents.isLoadingMainFrame()
    return unread === 0 && unknown ? null : { siteId: views.siteId, unread }
  }

  isShown(contents: SiteContents): boolean {
    const { views } = this
    return this.open && views?.contents === contents && views.page.getVisible()
  }

  reveal(): void {
    if (!this.open) this.toggle()
    else this.focusPage()
  }

  isOpened(): boolean {
    return this.views !== null && !this.views.contents.isDestroyed()
  }

  async requestClose(): Promise<boolean> {
    if (!(await this.deps.requestClosePopups())) return false
    const contents = this.views?.contents
    if (!contents || contents.isDestroyed()) return true
    return askToClose(contents, {
      close: () => contents.close({ waitForBeforeUnload: true }),
      force: () => contents.close()
    })
  }

  destroy(): void {
    const { views } = this
    if (!views) return
    this.views = null
    this.open = false
    this.stopSwirl()
    this.shot = null
    const hadUnread = this.unread > 0
    this.unread = 0
    this.error = null
    this.attempt = 0
    this.resizeFrom = null
    this.moveFrom = null
    this.cancelRetry()
    views.closePopups()
    const { window } = this.deps
    for (const view of [views.frame, views.page, views.swirl, views.button]) {
      if (!window.isDestroyed()) window.contentView.removeChildView(view)
    }
    const parts = [views.frame, views.swirl, views.button].map((view) => view.webContents)
    for (const contents of [views.contents, ...parts]) {
      if (contents && !contents.isDestroyed()) contents.close()
    }
    // 창이 닫히는 중에는 알릴 화면이 없다.
    if (hadUnread && !window.isDestroyed()) this.deps.onUnread()
  }

  private create(site: Site): void {
    const preferences = sitePreferences(site.id, CHAT_ID)
    // 창을 닫아 둔 동안에도 새 메시지를 제때 알아야 한다.
    const page = new WebContentsView({
      webPreferences: { ...preferences, backgroundThrottling: false }
    })
    page.setVisible(false)
    const contents = page.webContents
    this.deps.protect(contents.session, site.id)
    const closePopups = this.deps.attach(contents, site.id)
    this.views = {
      siteId: site.id,
      url: site.url,
      page,
      contents,
      button: createPartView('button'),
      frame: createPartView('frame'),
      swirl: createPartView('swirl'),
      closePopups
    }
    this.watch(contents, site.id)
    contents.once('destroyed', () => {
      // 앱이 닫은 것이 아니라 페이지가 스스로 닫혔다. 창을 다시 열면 새로 만든다.
      if (this.views?.contents !== contents) return
      this.open = false
      this.setUnread(0)
      this.setError('화면이 닫혔습니다.')
      this.render()
    })
    contents.loadURL(site.url).catch(() => undefined)
  }

  private watch(contents: WebContents, siteId: string): void {
    const { deps } = this
    watchContents(contents, {
      isPopup: false,
      window: deps.window,
      onNavigated: (url, sameDocument) => {
        this.attempt = 0
        deps.onNavigated(CHAT_ID, url, sameDocument)
      },
      // 이유는 창 안에 보여 준다. 뒤에서 여는 화면이라 앱 알림으로 띄우지 않는다.
      onNotice: () => undefined,
      onMail: (url) => deps.onMail(url),
      onStarted: () => this.setError(null),
      onFailed: ({ message }) => this.fail(message),
      onCrashed: (message) => this.fail(message)
    })
    contents.on('will-navigate', (event) => this.divert(event, contents))
    contents.on('page-title-updated', () => this.setUnread(unreadFromTitle(contents.getTitle())))
    bindShortcuts(
      contents,
      (shortcut) => {
        if (contents.isDestroyed()) return
        if (shortcut === 'search') deps.onSearch()
        else if (shortcut === 'close-tab') {
          if (this.open) this.toggle()
        } else if (isPageCommand(shortcut)) deps.runCommand(contents, siteId, shortcut)
      },
      {
        pageKeys: true,
        // 탭을 다루는 키는 채팅에 할 일이 없으므로 페이지에 둔다.
        handles: (shortcut) =>
          shortcut === 'search' || shortcut === 'close-tab' || isPageCommand(shortcut)
      }
    )
  }

  /** 안 읽은 수는 알 수 없게 되므로 지우고, 닫혀 있어도 다시 시도한다. */
  private fail(message: string): void {
    // 수를 지우기 전에 실패를 남겨야, 지운 0이 읽은 것으로 전해지지 않는다.
    this.setError(message)
    this.setUnread(0)
    this.publish()
    this.cancelRetry()
    this.retry = setTimeout(() => this.reload(), retryDelay(this.attempt))
    this.attempt += 1
  }

  private setUnread(unread: number): void {
    if (unread === this.unread) return
    this.unread = unread
    this.publish()
    this.deps.onUnread()
  }

  private cancelRetry(): void {
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
  }

  private reload(): void {
    this.cancelRetry()
    const { views } = this
    if (!views || views.contents.isDestroyed()) return
    views.contents.loadURL(views.url).catch(() => undefined)
  }

  /** 창이 다른 곳의 화면으로 바뀌지 않게, 밖으로 가는 이동은 탭에서 연다. */
  private divert(event: Electron.Event<{ url: string }>, contents: WebContents): void {
    const { url } = event
    // 닫아 둔 창에서는 누른 사람이 없다. 로그인 이동이 탭을 멋대로 열지 않게 둔다.
    const siteId = this.views?.siteId
    if (!this.open || siteId === undefined) return
    const request = { url, frameName: '', disposition: 'foreground-tab', hasPostBody: false }
    const decided = decidePanelOpen(request, siteId, webUrlOf(contents), this.deps.sites())
    if (decided.kind === 'site-tab') this.deps.openSite(decided.siteId, url)
    else if (decided.kind === 'tab') this.deps.openTemp(url)
    else return
    event.preventDefault()
  }

  private setError(error: string | null): void {
    if (error === this.error) return
    this.error = error
    this.render()
    this.publish()
  }

  private toggle(): void {
    const { views } = this
    if (!views) return
    this.moveFrom = null
    this.open = !this.open
    if (this.open && views.contents.isDestroyed()) return this.recreate()
    if (this.open && this.error !== null) {
      this.error = null
      this.reload()
    }
    if (this.open) this.unfurl()
    else void this.gather()
    this.publish()
    if (!this.open) this.deps.restoreFocus()
  }

  /** 버튼에서 소용돌이로 펼쳐져 창이 된다. */
  private unfurl(): void {
    this.stopSwirl()
    this.swirl('in')
  }

  /** 창이 소용돌이로 말려 들어가 버튼이 된다. */
  private async gather(): Promise<void> {
    this.stopSwirl()
    if (isReduced()) return this.render()
    this.leaving = true
    const id = this.swirlId
    const shot = await Promise.race([
      this.shootPanel().catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), SHOT_WAIT_MS))
    ])
    // 찍는 사이에 다시 열었거나 화면을 없앴다.
    if (id !== this.swirlId) return
    this.shot = shot ?? this.shot
    this.swirl('out')
  }

  private async shootPanel(): Promise<Shot | null> {
    const { views, size } = this
    if (!views || !views.frame.getVisible()) return null
    const [frameShot, pageShot] = await Promise.all([
      shoot(views.frame.webContents),
      this.error === null ? shoot(views.contents) : null
    ])
    return { size, frameShot, pageShot }
  }

  /**
   * 열 때는 펼친 뒤에 실제 창을 아래에 보이고 그림을 지운다.
   * 닫을 때는 그림을 창 위에 겹친 뒤에 실제 창을 숨기고 말아 넣는다.
   */
  private swirl(kind: SwirlKind): void {
    const { views, place } = this
    if (!views || this.deps.window.isDestroyed()) return
    const layout = chatLayout(place.bounds, this.size, this.spot)
    this.swirlHome = layout.panel
    const id = this.swirlId + 1
    const end = (): void => {
      this.cover = null
      this.leaving = false
      this.render()
    }
    if (kind === 'in') {
      this.phase('instead', SWIRL_IN_MS, () => {
        this.phase('over', SWIRL_FADE_MS, end)
        this.focusPage()
      })
    } else {
      this.phase('over', 0, () => this.phase('instead', SWIRL_OUT_MS, end))
    }
    if (this.cover === null || views.swirl.webContents.isDestroyed()) return
    const local = (bounds: ContentBounds): ContentBounds => ({
      ...bounds,
      x: bounds.x - place.bounds.x,
      y: bounds.y - place.bounds.y
    })
    const { shot, size } = this
    const usable = shot?.size.width === size.width && shot.size.height === size.height ? shot : null
    const message: ChatSwirl = {
      id,
      kind,
      title: this.title(views.siteId),
      area: { width: place.bounds.width, height: place.bounds.height },
      panel: local(layout.panel),
      page: local(layout.page),
      button: local(layout.button),
      frameShot: usable?.frameShot ?? null,
      pageShot: usable?.pageShot ?? null
    }
    views.swirl.webContents.send(CHAT_CHANNEL.swirl, message)
  }

  /** 소용돌이 화면이 다 그렸다고 알리거나 시간이 지나면 next로 넘어간다. */
  private phase(cover: 'over' | 'instead', ms: number, next: () => void): void {
    this.swirlId += 1
    const id = this.swirlId
    this.cover = cover
    this.motion.run(
      ms + SWIRL_SLACK_MS,
      () => undefined,
      () => id === this.swirlId && next()
    )
    this.render()
  }

  /** 소용돌이를 그만두고 창을 연 상태나 닫은 상태로 둔다. 부른 쪽에서 다시 그린다. */
  private stopSwirl(): void {
    // 멈춘 소용돌이의 두 단계와 번호가 겹치지 않게 한다.
    this.swirlId += 2
    this.cover = null
    this.leaving = false
    this.motion.finish()
  }

  private focusPage(): void {
    const { views } = this
    if (this.open && views && !views.contents.isDestroyed() && views.page.getVisible()) {
      views.contents.focus()
    }
  }

  /** 자리가 바뀌거나 가려졌으면 소용돌이를 바로 끝낸다. */
  private settle(siteId: string, layout: ChatLayout): void {
    if (this.cover === null) return
    const seen = chatVisibility({ siteId, open: true, ...this.place }).panel
    if (!seen || !this.swirlHome || !samePlace(this.swirlHome, layout.panel)) this.stopSwirl()
  }

  /** 스스로 닫힌 화면을 새로 만들어 연다. */
  private recreate(): void {
    this.destroy()
    this.sync()
    this.toggle()
  }

  private openInTab(): void {
    const siteId = this.views?.siteId
    if (siteId === undefined) return
    this.open = false
    this.deps.openSite(siteId)
    this.publish()
  }

  private move(raw: unknown): void {
    const move = parseChatMove(raw)
    const { views } = this
    if (!move || !views) return
    if (move.phase === 'start') {
      this.stopSwirl()
      this.moveFrom = this.spot
      this.render()
    }
    const from = this.moveFrom
    if (!from) return
    this.spot = moveChatButton(from, move, this.place.bounds)
    views.button.setBounds(chatLayout(this.place.bounds, this.size, this.spot).button)
    if (move.phase !== 'end') return
    this.moveFrom = null
    this.render()
    // 창 틀은 버튼의 자리에 따라 크기를 바꾸는 쪽이 달라진다.
    this.publish()
    if (this.spot.x !== from.x || this.spot.y !== from.y) this.deps.saveChatSpot(this.spot)
  }

  private resize(raw: unknown): void {
    const move = parseChatResize(raw)
    if (!move) return
    if (move.phase === 'start') this.resizeFrom = this.size
    const from = this.resizeFrom
    if (!from) return
    this.setSize(resizeChat(from, move, this.place.bounds, this.spot))
    if (move.phase !== 'end') return
    this.resizeFrom = null
    const { width, height } = this.size
    if (width !== from.width || height !== from.height) this.deps.saveChatSize(this.size)
  }

  private resetSize(): void {
    this.resizeFrom = null
    this.setSize(DEFAULT_CHAT_SIZE)
    this.deps.saveChatSize(DEFAULT_CHAT_SIZE)
  }

  /** 끄는 동안 자주 불린다. 화면을 다시 붙이지 않고 자리만 바꾼다. */
  private setSize(size: ChatSize): void {
    const swirling = this.cover !== null || this.leaving
    this.stopSwirl()
    this.size = size
    if (swirling) return this.render()
    const { views } = this
    if (!views) return
    const layout = chatLayout(this.place.bounds, size, this.spot)
    views.frame.setBounds(layout.panel)
    if (!views.contents.isDestroyed()) views.page.setBounds(layout.page)
  }

  private render(): void {
    const { views, place } = this
    const { window } = this.deps
    if (!views || window.isDestroyed()) return
    const layout = chatLayout(place.bounds, this.size, this.spot)
    this.settle(views.siteId, layout)
    const open = (this.open || this.leaving) && this.moveFrom === null
    const shown = chatVisibility({ siteId: views.siteId, open, ...place })
    const real = shown.panel && this.cover !== 'instead'
    const swirling = shown.panel && this.cover !== null
    const items = [
      { view: views.frame, bounds: layout.panel, visible: real },
      { view: views.page, bounds: layout.page, visible: real && this.error === null },
      { view: views.swirl, bounds: place.bounds, visible: swirling },
      { view: views.button, bounds: layout.button, visible: shown.button }
    ]
    for (const { view, bounds, visible } of items) {
      // 스스로 닫힌 화면은 다시 붙이지 않는다.
      if (view === views.page && views.contents.isDestroyed()) continue
      // 새로 연 탭의 화면보다 위에 있어야 한다. 이미 붙은 화면을 다시 붙이면 맨 위로 간다.
      window.contentView.addChildView(view)
      view.setBounds(bounds)
      view.setVisible(visible)
    }
  }

  private fromPart(sender: WebContents): boolean {
    const { views } = this
    if (!views) return false
    return [views.button, views.frame, views.swirl].some((view) => view.webContents === sender)
  }

  private title(siteId: string): string {
    return this.deps.sites().find((site) => site.id === siteId)?.name ?? ''
  }

  private publish(): void {
    const { views } = this
    if (!views) return
    const title = this.title(views.siteId)
    const { open, unread, error } = this
    const state: ChatState = { title, open, unread, error, anchor: chatAnchor(this.spot) }
    for (const { webContents } of [views.button, views.frame]) {
      if (!webContents.isDestroyed()) webContents.send(CHAT_CHANNEL.state, state)
    }
  }
}

export function createChatDock(deps: ChatDockDeps): ChatDock {
  return new Dock(deps)
}
