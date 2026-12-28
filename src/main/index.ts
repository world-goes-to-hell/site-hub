import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, clipboard, ClipboardItem, dialog, Menu, nativeImage, shell, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { SHELL_EVENT, type ShortcutName, type UpdateStatus } from '../shared/ipc-shell'
import { sessionOf } from '../shared/tab-session'
import type { Theme } from '../shared/theme'
import type { Result } from '../shared/types'
import { createAccountService } from './account-service'
import { createAppState, type AppStateHolder } from './app-state'
import { createAutoStart } from './auto-start'
import { createAutofillController, type AutofillController } from './autofill/controller'
import { createBookmarkImporter } from './bookmark-import'
import { createCaptureOutput } from './capture'
import { createClipboardGuard, type ClipboardGuard } from './clipboard-guard'
import { createDownloads } from './downloads'
import { registerShellIpc } from './ipc'
import { createNotificationLog, knownUnread } from './notification-log'
import { confirmCertificate, confirmMedia, confirmRestart } from './native-dialogs'
import { createQuitPath, type QuitPath, type QuitTasks } from './quit'
import { createShellWindow, loadShellScreen } from './shell-window'
import { bindShortcuts, type Shortcut } from './shortcuts'
import { registerSiteIpc } from './site-ipc'
import { siteListDialogs } from './site-list-dialogs'
import { createSiteListTransfer } from './site-list-transfer'
import { createSiteService, type SiteService } from './site-service'
import { createAccountStore, type AccountStore } from './store/account-store'
import { safeStorageCipher } from './store/crypto'
import { createIconStore, type IconStore } from './store/icon-store'
import { createSettingsStore, type SettingsStore } from './store/settings-store'
import { createSessionStore, type SessionStore } from './store/session-store'
import { createSiteStore, type SiteStore } from './store/site-store'
import { systemClipboard } from './system-clipboard'
import { applyTheme } from './theme'
import { BADGE_SIZE, createTaskbarBadge } from './taskbar-badge'
import { startUpdater, unconfiguredUpdater, type Updater } from './updater'
import { createSessionGuard, type SessionGuard } from './views/session-setup'
import { createChatDock, type ChatDock, type ChatDockDeps } from './views/chat-dock'
import { watchFavicons } from './views/favicon-watch'
import { webUrlOf } from './views/site-contents'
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
    return { sites, accounts, settings, session, icons: await createIconStore(dir) }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`저장한 사이트나 계정 파일을 읽지 못했습니다.\n${detail}`, { cause: error })
  }
}

function recoveryNotice({ sites, accounts }: Stores): string | null {
  const describe = (name: string, backup: string | null): string[] =>
    backup ? [`${name} 파일이 손상되어 빈 목록으로 시작합니다. 원본은 ${backup}에 보관했습니다.`] : []
  const lines = [
    ...describe('사이트', sites.recoveredFrom),
    ...describe('계정', accounts.recoveredFrom)
  ]
  return lines.length > 0 ? lines.join('\n') : null
}

/**
 * 검색은 앱 화면이 처리한다. 창이나 메뉴가 열린 동안에는 뒤의 탭을 건드리지 않는다.
 * 겹쳐 열지 않는 것은 앱 화면이 판단한다. 새 탭은 앱 화면에만 있어, 탭이 없을 때의 닫기도 넘긴다.
 */
function shortcutRunner(
  views: ViewManager,
  state: AppStateHolder,
  forward: (name: ShortcutName) => void
): (shortcut: Shortcut) => void {
  return (shortcut) => {
    if (shortcut === 'search') return forward('search')
    if (views.isOverlayOpen()) return
    if (shortcut === 'reopen-tab') return views.reopen()
    const tabId = views.activeTabId()
    if (tabId === null) return shortcut === 'close-tab' ? forward('close-tab') : undefined
    if (shortcut === 'find' || shortcut === 'capture') return forward(shortcut)
    state.clearNotices()
    if (shortcut === 'close-tab') void views.close(tabId)
    else views.navigate(shortcut)
  }
}

function accountService(
  { sites, accounts }: Stores,
  service: SiteService,
  autofill: AutofillController,
  guard: ClipboardGuard
) {
  return createAccountService({
    sites: () => sites.list(),
    accounts,
    inOrder: (task) => service.inOrder(task),
    clipboard: { writeText: systemClipboard.writeText, copySecret: guard.copySecret },
    onAccountsEdited: (siteId, usernames) => autofill.forgetPrompts(siteId, usernames)
  })
}

/** 처리하지 않으면 Electron이 모두 차단한다. 승인한 개발 사이트만 연다. */
function guardCertificates(
  siteOf: (contents: Electron.WebContents) => string | null,
  guard: SessionGuard
): void {
  app.on('certificate-error', (event, contents, url, error, { fingerprint }, callback, isMainFrame) => {
    event.preventDefault()
    const siteId = siteOf(contents)
    const problem = { url, pageUrl: webUrlOf(contents), error, fingerprint, isMainFrame }
    void guard
      .trustCertificate(problem, siteId, contents)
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
  readonly quitTasks: QuitTasks
}

/**
 * 업데이트 서버 주소를 주고 만든 설치본에만 app-update.yml이 있다.
 * 없으면 확인을 시도하지 않는다.
 */
function createUpdater(window: BrowserWindow, quit: QuitPath): Updater {
  const appVersion = app.getVersion()
  const configured = app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'))
  if (!configured) return unconfiguredUpdater(appVersion)
  const notify = (_message: string, status: UpdateStatus): void => {
    if (!window.isDestroyed()) window.webContents.send(SHELL_EVENT.updateStatus, status)
  }
  return startUpdater(autoUpdater, notify, {
    appVersion,
    confirmRestart: (version) => confirmRestart(version, window),
    quitThen: quit.quitThen
  })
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

function wire(window: BrowserWindow, stores: Stores, updater: Updater): Wired {
  const { sites, accounts } = stores
  const send = (channel: string, value: unknown): void => {
    if (!window.isDestroyed()) window.webContents.send(channel, value)
  }
  const downloads = createDownloads({
    publish: (list) => send(SHELL_EVENT.downloads, list),
    openPath: (path) => shell.openPath(path),
    showInFolder: (path) => shell.showItemInFolder(path)
  })
  // 사이트와 임시 탭의 session은 화면을 만들 때 생기므로 그때마다 연결한다.
  app.on('session-created', (session) => {
    session.on('will-download', (_event, item) => downloads.track(item))
  })
  const badge = createTaskbarBadge(window, (bitmap) =>
    nativeImage.createFromBitmap(bitmap, { width: BADGE_SIZE, height: BADGE_SIZE, scaleFactor: 2 })
  )
  const notifications = createNotificationLog({
    publish: (list) => send(SHELL_EVENT.notifications, list),
    now: () => Date.now()
  })
  const state = createAppState(
    {
      sites: () => sites.list(),
      tabs: () => views.tabs(),
      activeTabId: () => views.activeTabId(),
      split: () => views.splitPair(),
      savePrompt: () => autofill.savePrompt(),
      accountChoice: () => autofill.accountChoice(),
      chatSiteId: () => chosenChatSite(stores),
      chatUnread: () => chat.unreadCount(),
      icons: () => stores.icons.iconsFor(stores.sites.list()),
      publish: (next) => {
        badge.show(next.unread)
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
    tabOf: (contents) => views.tabOf(contents) ?? chat.tabOf(contents),
    activeTab: () => views.activeTab(),
    onChange: () => state.changed(),
    onNotice: (notice) => state.setNotice(notice)
  })
  registerSiteIpc(autofill)
  const runShortcut = shortcutRunner(views, state, (name) => {
    // 찾을 글자가 사이트의 입력칸에 들어가지 않게 먼저 앱 화면으로 입력을 옮긴다.
    if (name === 'find' && !window.isDestroyed()) window.webContents.focus()
    send(SHELL_EVENT.shortcut, name)
  })
  bindShortcuts(window.webContents, runShortcut)
  bindEditMenu(window.webContents)
  const service = createSiteService({ sites, accounts, views, onChange: changed })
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
  guardCertificates(siteOfContents, sessionGuard)
  const guard = createClipboardGuard(systemClipboard)
  const edits = accountService(stores, service, autofill, guard)
  const ipc = { window, state, service, accounts: edits, views, autofill }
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
  registerShellIpc({ ...ipc, theme, capture, bookmarks, siteList, autoStart, downloads, notifications, updater, setChatSite, sites: () => sites.list() })
  return { views, chat, quitTasks: [() => stores.session.flush(), () => views.flushCookies(), () => guard.dispose()] }
}

async function start(): Promise<void> {
  await app.whenReady()
  const stores = await openStores()
  applyTheme(stores.settings.theme())
  const window = createShellWindow(APP_NAME)
  app.on('second-instance', () => focusWindow(window))
  // 종료할 때는 쿠키를 디스크에 쓰고 복사한 비밀번호를 지운다. 업데이트 설치도 같은 절차를 거친다.
  const quit = createQuitPath(app, FLUSH_TIMEOUT_MS, () =>
    window.isDestroyed() ? app.quit() : window.close()
  )
  const { views, chat, quitTasks } = wire(window, stores, createUpdater(window, quit))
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
  askBeforeClose(window, closable, quit.cancel)
  window.on('closed', () => {
    stores.session.freeze()
    chat.destroy()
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
}

function focusWindow(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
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
  app.setAppUserModelId(APP_ID)
  // 기본 메뉴의 단축키는 창을 닫거나 앱 화면을 새로고침하고 확대한다. 필요한 것은 shortcuts.ts가 처리한다.
  Menu.setApplicationMenu(null)
  app.on('window-all-closed', () => app.quit())
  start().catch(quitWithError)
}
