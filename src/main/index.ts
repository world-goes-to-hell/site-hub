import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, clipboard, ClipboardItem, dialog, Menu, nativeImage, shell, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { AlertSettings } from '../shared/alerts'
import { SHELL_EVENT, type ShortcutName, type UpdateStatus } from '../shared/ipc-shell'
import { sessionOf } from '../shared/tab-session'
import { SITE_CHANNEL } from '../shared/ipc-site'
import type { Theme } from '../shared/theme'
import type { Result } from '../shared/types'
import { createAgentControl, registerCommand, type AgentControl } from './agent/agent-control'
import { createAgentService, type AgentService } from './agent/agent-service'
import { createAgentScreen } from './agent/create-screen'
import { CONNECTION_FILE, startPipeServer } from './agent/pipe-server'
import { createAlerts, type Alerts } from './alerts'
import { createAccountService } from './account-service'
import { createAppState, type AppStateHolder } from './app-state'
import { createAutoStart } from './auto-start'
import { createAutofillController, type AutofillController } from './autofill/controller'
import { createBookmarkImporter } from './bookmark-import'
import { createCaptureOutput } from './capture'
import { createClipboardGuard, type ClipboardGuard } from './clipboard-guard'
import { createDownloads } from './downloads'
import { registerShellIpc } from './ipc'
import { createReportService } from './report-service'
import { createNotificationLog, knownUnread } from './notification-log'
import { confirmCertificate, confirmMedia, confirmRestart } from './native-dialogs'
import { createQuitPath, type QuitPath, type QuitTasks } from './quit'
import { createShellWindow, loadShellScreen } from './shell-window'
import { closeSourceWindows } from './page-files'
import { createShortcutRouter } from './shortcut-router'
import { bindShortcuts, type Shortcut } from './shortcuts'
import { createRoomClicks, type RoomClicks } from './room-clicks'
import { createScreenService } from './screen-service'
import { registerSiteIpc } from './site-ipc'
import { siteListDialogs } from './site-list-dialogs'
import { createSiteListTransfer } from './site-list-transfer'
import { createSiteService, type SiteService } from './site-service'
import { createAccountStore, type AccountStore } from './store/account-store'
import { safeStorageCipher } from './store/crypto'
import { createIconStore, type IconStore } from './store/icon-store'
import { createScreenStore, type ScreenStore } from './store/screen-store'
import { createSettingsStore, type SettingsStore } from './store/settings-store'
import { createSessionStore, type SessionStore } from './store/session-store'
import { createSiteStore, type SiteStore } from './store/site-store'
import { systemClipboard } from './system-clipboard'
import { applyTheme } from './theme'
import { BADGE_SIZE, createTaskbarBadge } from './taskbar-badge'
import { createTray, type AppTray } from './tray'
import { createUpdateCards } from './update-cards'
import { startUpdater, unconfiguredUpdater, type Updater } from './updater'
import { browserUserAgent } from './user-agent'
import { createSessionGuard, type SessionGuard } from './views/session-setup'
import { createChatDock, type ChatDock, type ChatDockDeps } from './views/chat-dock'
import { watchFavicons } from './views/favicon-watch'
import { webUrlOf } from './views/site-contents'
import { createPageLog } from './views/page-log'
import { createToastWindow } from './views/toast-window'
import { bindEditMenu } from './views/context-menu'
import { createViewManager, type ViewManager, type ViewManagerDeps } from './views/view-manager'
import { askBeforeClose } from './window-close'

const APP_ID = 'io.github.worldgoestohell.sitehub'
const APP_NAME = 'Site.Hub'
const FLUSH_TIMEOUT_MS = 3000

interface Stores {
  readonly sites: SiteStore
  readonly accounts: AccountStore
  readonly settings: SettingsStore
  readonly session: SessionStore
  readonly icons: IconStore
  readonly screens: ScreenStore
}

// 시험에서 실제 사용자 데이터를 건드리지 않도록, 개발 실행에서만 저장 경로를 바꾼다.
function applyUserDataOverride(): void {
  const dir = process.env['SITE_HUB_USER_DATA']
  if (!app.isPackaged && dir) app.setPath('userData', dir)
}

/** 읽지 못하면 빈 목록으로 시작하지 않고 실패한다. 그대로 두면 기존 파일을 덮어쓴다. */
async function openStores(): Promise<Stores> {
  const dir = app.getPath('userData')
  try {
    const sites = await createSiteStore(dir)
    const accounts = await createAccountStore(dir, safeStorageCipher())
    const settings = await createSettingsStore(dir)
    const session = await createSessionStore(dir, safeStorageCipher())
    const screens = await createScreenStore(dir, safeStorageCipher())
    return { sites, accounts, settings, session, screens, icons: await createIconStore(dir) }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`저장한 사이트나 계정 파일을 읽지 못했습니다.\n${detail}`, { cause: error })
  }
}

function recoveryNotice({ sites, accounts, screens }: Stores): string | null {
  const describe = (name: string, backup: string | null): string[] =>
    backup ? [`${name} 파일이 손상되어 빈 목록으로 시작합니다. 원본은 ${backup}에 보관했습니다.`] : []
  const lines = [
    ...describe('사이트', sites.recoveredFrom),
    ...describe('계정', accounts.recoveredFrom),
    ...describe('화면 바로 가기', screens.recoveredFrom)
  ]
  return lines.length > 0 ? lines.join('\n') : null
}

/** 글자를 치게 되는 동작은 사이트의 입력칸에 들어가지 않게 먼저 앱 화면으로 입력을 옮긴다. */
const TYPES_IN_SHELL: ReadonlySet<ShortcutName> = new Set<ShortcutName>([
  'find',
  'find-next',
  'find-previous',
  'focus-address',
  'new-tab',
  'bookmark',
  'downloads'
])

function shortcutRunner(
  window: BrowserWindow,
  views: ViewManager,
  state: AppStateHolder,
  send: (name: ShortcutName) => void
): (shortcut: Shortcut) => void {
  return createShortcutRouter({
    views,
    window: {
      close: () => window.close(),
      toggleFullScreen: () => window.setFullScreen(!window.isFullScreen())
    },
    forward: (name) => {
      if (TYPES_IN_SHELL.has(name) && !window.isDestroyed()) window.webContents.focus()
      send(name)
    },
    clearNotices: () => state.clearNotices()
  })
}

function accountService(
  { sites, accounts }: Stores,
  service: SiteService,
  autofill: AutofillController,
  views: ViewManager,
  guard: ClipboardGuard
) {
  return createAccountService({
    sites: () => sites.list(),
    accounts,
    inOrder: (task) => service.inOrder(task),
    clipboard: { writeText: systemClipboard.writeText, copySecret: guard.copySecret },
    onAccountsEdited: (siteId, usernames) => autofill.forgetPrompts(siteId, usernames),
    onAccountGone: (accountId) => views.closeAccount(accountId)
  })
}

/** 처리하지 않으면 Electron이 모두 차단한다. 승인한 개발 사이트만 연다. */
function guardCertificates(
  siteOf: (contents: Electron.WebContents) => string | null,
  agent: Pick<AgentService, 'tabOf'>,
  guard: SessionGuard
): void {
  app.on('certificate-error', (event, contents, url, error, { fingerprint }, callback, isMainFrame) => {
    event.preventDefault()
    // AI 창에서는 묻지 않는다. 묻는 창이 사용자가 쓰던 창의 포커스를 가져간다.
    const agentTab = agent.tabOf(contents)
    const siteId = agentTab ? agentTab.siteId : siteOf(contents)
    const problem = { url, pageUrl: webUrlOf(contents), error, fingerprint, isMainFrame }
    void guard
      .trustCertificate(problem, siteId, contents, agentTab === null)
      .then(callback)
  })
}

function createGuard(window: BrowserWindow, sites: SiteStore): SessionGuard {
  return createSessionGuard({
    sites: () => sites.list(),
    confirmMedia: (question, contents) => confirmMedia(question, contents, window),
    confirmCertificate: (question, contents) => confirmCertificate(question, contents, window)
  })
}

type ViewHooks = Pick<
  ViewManagerDeps,
  | 'onChange'
  | 'onNavigated'
  | 'onShortcut'
  | 'onNotice'
  | 'onArrange'
  | 'onCloseSite'
  | 'onFound'
  | 'onTabDrop'
  | 'zoom'
> & { openSite: SiteService['open'] }

/** 사이트 화면을 만들고 권한과 인증서 정책을 건다. */
function createSiteViews(
  window: BrowserWindow,
  sites: SiteStore,
  guard: SessionGuard,
  hooks: ViewHooks
): ViewManager {
  const { openSite, ...events } = hooks
  const views = createViewManager({
    ...events,
    window,
    sites: () => sites.list(),
    onOpenSite: (siteId, url) => {
      const opened = openSite(siteId, url)
      if (!opened.ok) hooks.onNotice(opened.reason)
    },
    onOpenExternal: (url) => {
      const failed = (): void => hooks.onNotice('기본 프로그램으로 주소를 열지 못했습니다.')
      shell.openExternal(url).catch(failed)
    },
    protect: (...target) => guard.protect(...target)
  })
  return views
}

/** quitTasks는 앱이 끝나기 전에 마쳐야 하는 일이다. */
interface Wired {
  readonly views: ViewManager
  readonly chat: ChatDock
  readonly alerts: Alerts<Electron.WebContents>
  readonly agent: AgentService
  readonly agentControl: AgentControl
  readonly quitTasks: QuitTasks
}

/**
 * 업데이트 서버 주소를 주고 만든 설치본에만 app-update.yml이 있다.
 * 없으면 확인을 시도하지 않는다.
 */
function createUpdater(
  window: BrowserWindow,
  quit: QuitPath,
  alerts: () => Alerts<Electron.WebContents>
): Updater {
  const appVersion = app.getVersion()
  const configured = app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'))
  if (!configured) return unconfiguredUpdater(appVersion)
  const cards = createUpdateCards({
    alerts,
    confirmRestart: (version) => confirmRestart(version, window)
  })
  let phase: UpdateStatus['phase'] = 'idle'
  const notify = (_message: string, status: UpdateStatus): void => {
    if (!window.isDestroyed()) window.webContents.send(SHELL_EVENT.updateStatus, status)
    if (phase === 'downloading' && status.phase === 'available') cards.downloadFailed(updater.download)
    phase = status.phase
  }
  const updater = startUpdater(autoUpdater, notify, {
    appVersion,
    confirmDownload: cards.confirmDownload,
    confirmRestart: cards.confirmRestart,
    quitThen: quit.quitThen
  })
  return updater
}

function bookmarkImporter(sites: SiteStore, service: SiteService) {
  return createBookmarkImporter({
    localAppData: process.env['LOCALAPPDATA'] ?? '',
    sites,
    inOrder: (task) => service.inOrder(task)
  })
}

type ChatHooks = Omit<ChatDockDeps, 'window' | 'sites' | 'chatSiteId' | 'chatSize' | 'chatSpot' | 'protect'>

/** 설정한 사이트가 목록에 없으면 사용 안 함이다. */
function chosenChatSite({ sites, settings }: Stores): string | null {
  const id = settings.chatSiteId()
  return sites.list().some((site) => site.id === id) ? id : null
}

function createChat(
  window: BrowserWindow,
  stores: Stores,
  guard: SessionGuard,
  service: () => SiteService,
  hooks: ChatHooks
): ChatDock {
  return createChatDock({
    ...hooks,
    window,
    sites: () => stores.sites.list(),
    // 지우는 중인 사이트를 다시 열면, 지운 쿠키가 다시 쓰인다.
    chatSiteId: () => {
      const id = chosenChatSite(stores)
      return id !== null && !service().isWiping(id) ? id : null
    },
    chatSize: () => stores.settings.chatSize(),
    chatSpot: () => stores.settings.chatSpot(),
    protect: (...target) => guard.protect(...target)
  })
}

function chatSetting(stores: Stores, changed: () => void) {
  return async (siteId: string | null): Promise<Result<null>> => {
    if (siteId !== null && !stores.sites.list().some((site) => site.id === siteId)) {
      return { ok: false, reason: '등록한 사이트가 아닙니다.' }
    }
    try {
      await stores.settings.setChatSite(siteId)
    } catch {
      return { ok: false, reason: '설정을 저장하지 못했습니다. 다시 시도하세요.' }
    }
    changed()
    return { ok: true, value: null }
  }
}

/** 40px 칸에 그린다. 화면 배율이 커도 흐리지 않게 넉넉히 만든다. */
const THUMBNAIL_SIZE = { width: 96, height: 96 }

function wire(window: BrowserWindow, stores: Stores, updater: Updater, tray: AppTray): Wired {
  const { sites, accounts } = stores
  const send = (channel: string, value: unknown): void => {
    if (!window.isDestroyed()) window.webContents.send(channel, value)
  }
  const downloads = createDownloads({
    publish: (list) => send(SHELL_EVENT.downloads, list),
    openPath: (path) => shell.openPath(path),
    showInFolder: (path) => shell.showItemInFolder(path),
    createThumbnail: async (path) => {
      const image = await nativeImage.createThumbnailFromPath(path, THUMBNAIL_SIZE)
      return image.isEmpty() ? null : image.toDataURL()
    }
  })
  // 오류 제보에 담을 것을 모은다. 메모리에만 두고 화면을 새로 열면 비운다.
  const pageLog = createPageLog()
  app.on('web-contents-created', (_event, contents) => pageLog.watch(contents))
  // 사이트와 임시 탭의 session은 화면을 만들 때 생기므로 그때마다 연결한다.
  app.on('session-created', (session) => {
    session.on('will-download', (_event, item, contents) => {
      // AI 창의 내려받기는 그 창이 막는다.
      if (!contents || !agent.tabOf(contents)) downloads.track(item)
    })
    pageLog.watchRequests(session)
  })
  const badge = createTaskbarBadge(window, (bitmap) =>
    nativeImage.createFromBitmap(bitmap, { width: BADGE_SIZE, height: BADGE_SIZE, scaleFactor: 2 })
  )
  window.on('show', () => badge.redraw())
  const notifications = createNotificationLog({
    publish: (list) => send(SHELL_EVENT.notifications, list),
    now: () => Date.now()
  })
  const state = createAppState(
    {
      sites: () => sites.list(),
      tabs: () => views.tabs(),
      screens: () => stores.screens.list(),
      activeTabId: () => views.activeTabId(),
      split: () => views.splitPair(),
      savePrompt: () => autofill.savePrompt(),
      accountChoice: () => autofill.accountChoice(),
      accountsId: () => autofill.accountsId(),
      chatSiteId: () => chosenChatSite(stores),
      chatUnread: () => chat.unreadCount(),
      icons: () => stores.icons.iconsFor(stores.sites.list()),
      publish: (next) => {
        badge.show(next.unread)
        tray.showUnread(next.unread)
        notifications.record(knownUnread(next.tabs, next.sites, chat.unreadCount()))
        stores.session.save(sessionOf(next.tabs, next.activeTabId))
        send(SHELL_EVENT.stateChanged, next)
      }
    },
    recoveryNotice(stores)
  )
  const sessionGuard = createGuard(window, sites)
  const siteOfContents = (contents: Electron.WebContents): string | null =>
    views.siteOf(contents) ?? chat.tabOf(contents)?.siteId ?? null
  watchFavicons({
    icons: stores.icons,
    sites: () => sites.list(),
    siteOf: siteOfContents,
    changed: () => state.changed(),
    keepForTab: (contents, pageUrl, icon) => views.setTabIcon(contents, pageUrl, icon)
  })
  const changed = (): void => {
    sessionGuard.sync()
    autofill.sync()
    views.refreshPopups()
    chat.sync()
    agent.sync()
    state.changed()
  }
  const views = createSiteViews(window, sites, sessionGuard, {
    onChange: changed,
    onNavigated: (...move) => autofill.onNavigated(...move),
    onShortcut: (shortcut) => runShortcut(shortcut),
    openSite: (siteId, url) => service.open(siteId, url),
    onArrange: (place) => chat.arrange(place),
    onCloseSite: (siteId) => chat.closeSite(siteId),
    onFound: (result) => send(SHELL_EVENT.findResult, result),
    onTabDrop: (drop) => send(SHELL_EVENT.tabDrop, drop),
    zoom: {
      saved: (siteId) => stores.settings.zoomOf(siteId),
      save: (siteId, factor) => {
        stores.settings
          .setZoom(siteId, factor)
          .catch(() => state.setNotice('화면 배율을 저장하지 못했습니다.'))
      }
    },
    onNotice: (notice) => state.setNotice(notice)
  })
  const autofill = createAutofillController({
    sites: () => sites.list(),
    accounts,
    tabOf: (contents) =>
      views.tabOf(contents) ?? chat.tabOf(contents) ?? agent.tabOf(contents),
    activeTab: () => views.activeTab(),
    onChange: () => state.changed(),
    onNotice: (notice) => state.setNotice(notice)
  })
  const agent = createAgentService({
    sites: () => sites.list(),
    accounts: (siteId) => accounts.list(siteId),
    createScreen: (options) =>
      createAgentScreen(options, {
        sites: () => sites.list(),
        passwordsOf: async (siteId) => {
          const revealed = await Promise.all(accounts.list(siteId).map(({ id }) => accounts.reveal(id)))
          return revealed.flatMap((each) => (each.ok ? [each.value.password] : []))
        },
        log: pageLog,
        onNavigated: (...move) => autofill.onNavigated(...move)
      }),
    onChange: () => autofill.sync()
  })
  const agentControl = createAgentControl({
    service: agent,
    saved: () => stores.settings.agentControl(),
    save: (enabled) => stores.settings.setAgentControl(enabled),
    start: () => startPipeServer({ dir: app.getPath('userData'), service: agent })
  })
  const runShortcut = shortcutRunner(window, views, state, (name) =>
    send(SHELL_EVENT.shortcut, name)
  )
  bindShortcuts(window.webContents, runShortcut)
  bindEditMenu(window.webContents)
  const service = createSiteService({
    sites,
    accounts,
    views,
    screens: stores.screens,
    onChange: changed
  })
  const screens = createScreenService({
    store: stores.screens,
    sites: () => sites.list(),
    tabs: () => views.tabs(),
    open: (siteId, url) => service.open(siteId, url),
    changed: () => state.changed()
  })
  const openSite = (siteId: string, url?: string): void => {
    const opened = service.open(siteId, url)
    if (!opened.ok) state.setNotice(opened.reason)
  }
  const chat = createChat(window, stores, sessionGuard, () => service, {
    attach: (contents, siteId) => views.attachPanel(contents, siteId),
    openTemp: (url) => views.openTemp(url),
    openSite,
    onNavigated: (...move) => autofill.onNavigated(...move),
    onMail: (url) => views.openMail(url),
    onSearch: () => runShortcut('search'),
    runCommand: (...command) => views.runCommand(...command),
    restoreFocus: () => views.activate(views.activeTabId()),
    requestClosePopups: () => views.requestClosePanelPopups(),
    onUnread: () => state.changed(),
    saveChatSize: (size) => {
      stores.settings
        .setChatSize(size)
        .catch(() => state.setNotice('빠른 채팅 창의 크기를 저장하지 못했습니다.'))
    },
    saveChatSpot: (spot) => {
      stores.settings
        .setChatSpot(spot)
        .catch(() => state.setNotice('빠른 채팅 버튼의 자리를 저장하지 못했습니다.'))
    }
  })
  const toasts = createToastWindow({
    onOpen: (id) => alerts.opened(id),
    onClose: (id, stamp) => alerts.closed(id, stamp)
  })
  window.once('closed', () => toasts.destroy())
  window.once('closed', closeSourceWindows)
  const clicks = createRoomClicks<Electron.WebContents>({
    send: (contents, room, id) => {
      if (!contents.isDestroyed()) contents.send(SITE_CHANNEL.openRoom, room, id)
    },
    now: () => Date.now()
  })
  const alerts = createAlerts<Electron.WebContents>({
    settings: () => stores.settings.alerts(),
    siteOf: (contents) => {
      // 다른 계정의 알림은 내 알림에 섞지 않는다.
      if (views.isAccountScreen(contents)) return null
      const id = siteOfContents(contents)
      return sites.list().find((site) => site.id === id) ?? null
    },
    isWatching: (contents) =>
      views.isWatched(contents) ||
      (!window.isDestroyed() && window.isFocused() && chat.isShown(contents)),
    open: (target) => {
      focusWindow(window)
      if (!target) return
      const opened = openRoom(views, chat, clicks, openSite, target)
      if (!opened) state.setNotice('이 화면을 새로고침(Ctrl+R)하면 누른 알림의 대화가 열립니다.')
    },
    show: (next) => toasts.show(next)
  })
  registerSiteIpc(autofill, alerts, clicks)
  guardCertificates(siteOfContents, agent, sessionGuard)
  const guard = createClipboardGuard(systemClipboard)
  const edits = accountService(stores, service, autofill, views, guard)
  const report = createReportService({
    sites: () => sites.list(),
    activeTab: () => views.tabs().find(({ id }) => id === views.activeTabId()) ?? null,
    problems: () => {
      const tab = views.activeTab()
      // 탭의 contents는 자동 입력에 필요한 형태로 좁혀 두었을 뿐 WebContents다.
      return tab
        ? pageLog.problems(tab.contents as Electron.WebContents)
        : { errors: [], requests: [] }
    },
    write: (text) => systemClipboard.writeText(text),
    version: () => app.getVersion(),
    now: () => new Date()
  })
  const ipc = { window, state, service, screens, report, accounts: edits, views, autofill }
  const bookmarks = bookmarkImporter(sites, service)
  const inOrder = <T>(task: () => Promise<T>): Promise<T> => service.inOrder(task)
  const siteList = createSiteListTransfer({ sites, inOrder, ...siteListDialogs(window) })
  const setChatSite = chatSetting(stores, changed)
  const autoStart = createAutoStart(app)
  const theme = {
    current: () => stores.settings.theme(),
    choose: (next: Theme) => {
      applyTheme(next)
      return stores.settings.setTheme(next)
    }
  }
  const alertSettings = {
    current: () => stores.settings.alerts(),
    choose: async (next: AlertSettings) => {
      await stores.settings.setAlerts(next)
      alerts.refresh()
      tray.sync()
    },
    preview: () => {
      const { showBody } = stores.settings.alerts()
      const body = showBody ? '새 메시지가 오면 이렇게 보입니다.' : '새 메시지가 도착했습니다.'
      alerts.tell('홍길동', body)
    }
  }
  const capture = createCaptureOutput({
    copyImage: (png) =>
      clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]),
    askSavePath: async (name) => {
      const filters = [{ name: 'PNG 그림', extensions: ['png'] }]
      const defaultPath = join(app.getPath('pictures'), name)
      const picked = await dialog.showSaveDialog(window, { title: '화면 캡처 저장', defaultPath, filters })
      return picked.canceled || !picked.filePath ? null : picked.filePath
    },
    now: () => new Date()
  })
  const agentIpc = {
    ...agentControl,
    resume: () => {
      agent.resume()
      return { ok: true, value: agent.status() } as const
    },
    copyCommand: async (): Promise<Result<null>> => {
      const script = join(__dirname, 'agent-bridge.js')
      const file = join(app.getPath('userData'), CONNECTION_FILE)
      try {
        await systemClipboard.writeText(registerCommand(process.execPath, script, file))
        return { ok: true, value: null }
      } catch {
        return { ok: false, reason: '클립보드에 쓰지 못했습니다. 다시 시도하세요.' }
      }
    }
  }
  registerShellIpc({ ...ipc, agent: agentIpc, alerts: alertSettings, theme, capture, bookmarks, siteList, autoStart, downloads, notifications, updater, setChatSite, sites: () => sites.list() })
  return { views, chat, alerts, agent, agentControl, quitTasks: [() => agentControl.dispose(), () => stores.session.flush(), () => views.flushCookies(), () => guard.dispose()] }
}

type OpenTarget = Parameters<Parameters<typeof createAlerts<Electron.WebContents>>[0]['open']>[0]

/**
 * 알림을 보낸 화면을 앞으로 꺼내고, 그 방을 열라고 알린다.
 * 다 열린 페이지가 알림을 받을 줄 모르면(사이트가 바뀌기 전에 열어 둔 페이지) false다.
 */
function openRoom(
  views: ViewManager,
  chat: ChatDock,
  clicks: RoomClicks<Electron.WebContents>,
  openSite: (siteId: string) => void,
  { siteId, room, messageId, contents }: NonNullable<OpenTarget>
): boolean {
  const active = views.activeTab()
  const activeContents =
    active?.siteId === siteId && !views.isAccountScreen(active.contents)
      ? (active.contents as Electron.WebContents)
      : null
  const tab = contents.isDestroyed() ? null : views.tabOf(contents)
  const tell = (target: Electron.WebContents): boolean => {
    clicks.deliver(target, room, messageId)
    return clicks.isReady(target) || target.isLoadingMainFrame()
  }
  if (activeContents && clicks.isReady(activeContents)) return tell(activeContents)
  if (tab) {
    views.activate((tab.parent ?? tab).id)
    return tell(contents)
  }
  // 그 사이트의 탭을 보고 있으면 빠른 채팅은 열리지 않으므로, 보고 있는 탭에서 연다.
  if (activeContents) return tell(activeContents)
  if (!contents.isDestroyed() && chat.tabOf(contents)) {
    chat.reveal()
    return tell(contents)
  }
  // 보낸 화면이 닫혔다. 사이트를 열고, 페이지가 준비되면 그 방으로 보낸다.
  openSite(siteId)
  const opened = views.activeTab()
  return opened?.siteId !== siteId || tell(opened.contents as Electron.WebContents)
}

/** 창을 닫아도 앱을 끝내지 않는다. 끝내는 중이면 숨기지 않는다. */
function createHiding(window: BrowserWindow, settings: SettingsStore) {
  let quitting = false
  app.on('before-quit', () => {
    quitting = true
  })
  // Windows를 끝내거나 로그아웃할 때 숨어서 남으려 하지 않는다.
  window.on('query-session-end', () => {
    quitting = true
  })
  const tray = createTray({
    isWanted: () => settings.alerts().keepInTray,
    isMuted: () => !settings.alerts().enabled,
    setMuted: (muted) => {
      settings.setAlerts({ ...settings.alerts(), enabled: !muted }).catch(() => undefined)
    },
    open: () => focusWindow(window),
    quit: () => app.quit()
  })
  app.on('will-quit', () => tray.destroy())
  return {
    tray,
    startQuit: () => {
      quitting = true
    },
    cancelQuit: () => {
      quitting = false
    },
    /** 숨겼으면 true다. 처음 한 번은 앱이 남아 있다고 알려 준다. */
    hide: (tell: Alerts<Electron.WebContents>['tell']): boolean => {
      if (quitting || !settings.alerts().keepInTray) return false
      window.hide()
      if (!settings.isTrayTold()) {
        tell(APP_NAME, '창을 닫아도 알림을 받습니다. 끝내려면 트레이 아이콘을 오른쪽 클릭하세요.')
        settings.setTrayTold().catch(() => undefined)
      }
      return true
    }
  }
}

async function start(): Promise<void> {
  await app.whenReady()
  const stores = await openStores()
  applyTheme(stores.settings.theme())
  const window = createShellWindow(APP_NAME)
  app.on('second-instance', () => focusWindow(window))
  // 종료할 때는 쿠키를 디스크에 쓰고 복사한 비밀번호를 지운다. 업데이트 설치도 같은 절차를 거친다.
  const hiding = createHiding(window, stores.settings)
  const quit = createQuitPath(app, FLUSH_TIMEOUT_MS, () => {
    hiding.startQuit()
    if (window.isDestroyed()) app.quit()
    else window.close()
  })
  // 업데이트 확인은 네트워크를 거치므로, 물을 때는 아래에서 만든 alerts가 있다.
  const updater = createUpdater(window, quit, () => alerts)
  const { views, chat, alerts, agent, agentControl, quitTasks } = wire(window, stores, updater, hiding.tray)
  hiding.tray.sync()
  // 빠른 채팅의 화면과 팝업에도 저장하지 않은 내용이 있을 수 있다.
  const closable = {
    hasTabs: () => views.hasTabs() || chat.isOpened(),
    // 하나씩 닫는 동안의 탭을 적으면 다음에 되살릴 것이 없다.
    closeAll: async () => {
      stores.session.freeze()
      const closed = (await views.requestCloseAll()) && (await chat.requestClose())
      if (!closed) stores.session.resume()
      return closed
    }
  }
  const cancelQuit = (): void => {
    hiding.cancelQuit()
    quit.cancel()
  }
  askBeforeClose(window, closable, cancelQuit, () => hiding.hide(alerts.tell))
  window.on('closed', () => {
    stores.session.freeze()
    chat.destroy()
    agent.destroy()
    views.closeAll()
  })
  quit.finishBefore(quitTasks)
  // 되살리기 전의 빈 탭 목록을 적지 않는다.
  stores.session.freeze()
  await loadShellScreen(window)
  views.restore(stores.session.last)
  stores.session.resume()
  stores.sites
    .list()
    .filter((site) => site.autoOpen)
    .forEach((site) => views.openInBackground(site))
  chat.sync()
  // 연결을 받지 못해도 앱은 그대로 쓸 수 있다. 설정에서 다시 켤 수 있다.
  await agentControl.start().catch(() => undefined)
}

function focusWindow(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  if (!window.isVisible()) window.show()
  window.focus()
}

function quitWithError(error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error)
  dialog.showErrorBox(APP_NAME, `앱을 시작하지 못했습니다.\n${detail}`)
  app.quit()
}

// 잠금은 userData 경로마다 걸리므로 경로를 먼저 정한다.
applyUserDataOverride()

// 두 개가 같은 partition과 저장 파일을 쓰면 안 되므로 하나만 실행한다.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // Windows는 식별자가 같은 바로 가기의 아이콘을 작업 표시줄에 쓴다. 개발 실행이 알림을 띄우면 Electron 바로 가기가
  // 시작 메뉴에 생기므로, 설치한 앱과 식별자를 나눈다.
  app.setAppUserModelId(app.isPackaged ? APP_ID : `${APP_ID}.dev`)
  app.userAgentFallback = browserUserAgent(app.userAgentFallback)
  // 기본 메뉴의 단축키는 창을 닫거나 앱 화면을 새로고침하고 확대한다. 필요한 것은 shortcuts.ts가 처리한다.
  Menu.setApplicationMenu(null)
  app.on('window-all-closed', () => app.quit())
  start().catch(quitWithError)
}
