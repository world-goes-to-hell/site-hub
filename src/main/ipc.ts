import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { counterpartDestination, isApproved } from '../shared/counterpart'
import { parseAlerts, type AlertSettings } from '../shared/alerts'
import {
  SHELL_CHANNEL,
  type AgentStatus,
  type ContentBounds,
  type FindStep,
  type NavigateAction,
  type TabDragStep,
  type UpdateSiteOptions
} from '../shared/ipc-shell'
import { resolveAddressInput, webSearchUrl } from '../shared/site-rules'
import type { SplitTarget } from '../shared/split-view'
import { isTheme, type Theme } from '../shared/theme'
import type { ImportTarget, Result, Site, SiteInput } from '../shared/types'
import type { AgentControl } from './agent/agent-control'
import type { AccountService } from './account-service'
import type { AppStateHolder } from './app-state'
import type { AutoStart } from './auto-start'
import type { AutofillController } from './autofill/controller'
import type { BookmarkImporter } from './bookmark-import'
import type { Downloads } from './downloads'
import type { NotificationLog } from './notification-log'
import type { ReportService } from './report-service'
import type { ScreenService } from './screen-service'
import type { SiteListTransfer } from './site-list-transfer'
import type { SiteService } from './site-service'
import { isRecord } from './store/list-file'
import type { Updater } from './updater'
import type { CaptureOutput } from './capture'
import type { ViewManager } from './views/view-manager'

export interface ShellIpcDeps {
  readonly capture: CaptureOutput
  readonly alerts: {
    current(): AlertSettings
    choose(alerts: AlertSettings): Promise<void>
    preview(): void
  }
  readonly theme: { current(): Theme; choose(theme: Theme): Promise<void> }
  setChatSite(siteId: string | null): Promise<Result<null>>
  readonly window: BrowserWindow
  readonly state: AppStateHolder
  readonly service: SiteService
  readonly screens: ScreenService
  readonly report: ReportService
  readonly accounts: AccountService
  readonly views: ViewManager
  readonly autofill: AutofillController
  readonly bookmarks: BookmarkImporter
  readonly siteList: SiteListTransfer
  readonly autoStart: AutoStart
  readonly agent: AgentControl & {
    resume(): Result<AgentStatus>
    copyCommand(): Promise<Result<null>>
  }
  readonly downloads: Downloads
  readonly notifications: NotificationLog
  readonly updater: Updater
  sites(): readonly Site[]
}

type Handler = (...args: unknown[]) => unknown

const ACTIONS: Record<NavigateAction, true> = {
  back: true,
  forward: true,
  reload: true,
  'hard-reload': true,
  'zoom-in': true,
  'zoom-out': true,
  'zoom-reset': true,
  devtools: true
}

const FIND_STEPS: Record<FindStep, true> = { first: true, next: true, previous: true }

/** 앱 화면에서 온 값도 믿지 않는다. 형식이 다르면 요청을 거부한다. */
function reject(name: string): never {
  throw new TypeError(`잘못된 요청입니다: ${name}`)
}

function text(value: unknown, name: string): string {
  return typeof value === 'string' ? value : reject(name)
}

function flag(value: unknown, name: string): boolean {
  return typeof value === 'boolean' ? value : reject(name)
}

function texts(value: unknown, name: string): readonly string[] {
  return Array.isArray(value) ? value.map((item) => text(item, name)) : reject(name)
}

function toAction(value: unknown): NavigateAction {
  const known = typeof value === 'string' && Object.hasOwn(ACTIONS, value)
  return known ? (value as NavigateAction) : reject('action')
}

function toDragStep(value: unknown): TabDragStep {
  return value === 'tear' || value === 'move' || value === 'drop' ? value : reject('step')
}

function toFindStep(value: unknown): FindStep {
  const known = typeof value === 'string' && Object.hasOwn(FIND_STEPS, value)
  return known ? (value as FindStep) : reject('step')
}

function toBounds(value: unknown): ContentBounds {
  if (!isRecord(value)) return reject('bounds')
  const pixel = (raw: unknown): number =>
    typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : reject('bounds')
  return {
    x: pixel(value.x),
    y: pixel(value.y),
    width: pixel(value.width),
    height: pixel(value.height)
  }
}

function toSplitTarget(value: unknown): SplitTarget {
  if (!isRecord(value)) return reject('target')
  const { kind } = value
  return kind === 'site' || kind === 'tab' ? { kind, id: text(value.id, 'id') } : reject('target')
}

/** 사이트가 열려 있지 않으면 뒤에서 연 뒤에 옆에 놓는다. */
function openSplit(target: SplitTarget, { sites, service, views, state }: ShellIpcDeps): void {
  if (target.kind === 'site') {
    const site = sites().find(({ id }) => id === target.id)
    if (!site || service.isWiping(site.id)) return state.setNotice('사이트를 열 수 없습니다.')
    views.openInBackground(site)
  }
  views.split(target)
}

/** 보던 화면을 상대 환경에서 연다. 주소는 화면이 보낸 값이 아니라 지금 탭에서 계산한다. */
function openCounterpart(
  tabId: string,
  siteId: string,
  expectedUrl: string | undefined,
  { sites, service, views, state }: ShellIpcDeps
): void {
  const tabs = views.tabs()
  const tab = tabs.find(({ id }) => id === tabId)
  const destination = tab && counterpartDestination(tab, siteId, sites(), tabs)
  if (!destination) return state.setNotice('상대 환경의 사이트를 열 수 없습니다.')
  // 묻는 동안 화면이 이동했으면 확인받지 않은 주소다.
  const env = sites().find(({ id }) => id === destination.siteId)?.env
  if (env === undefined || !isApproved(destination.url, env, expectedUrl)) {
    return state.setNotice('보던 화면이 바뀌어 열지 않았습니다. 다시 눌러 주세요.')
  }
  const opened = service.open(destination.siteId, destination.url)
  if (!opened.ok) state.setNotice(opened.reason)
}

function toTarget(value: unknown): ImportTarget {
  if (!isRecord(value)) return reject('target')
  const { project, env } = value
  if (project !== null && typeof project !== 'string') return reject('target')
  return env === 'dev' || env === 'prod' || env === 'common' ? { project, env } : reject('target')
}

/** 분명히 true일 때만 계정을 남긴다. */
function toKeepAccounts(value: unknown): boolean {
  if (value === undefined) return false
  if (!isRecord(value)) return reject('options')
  return (value as UpdateSiteOptions).keepAccounts === true
}

/** 앱 창의 main frame이 보낸 요청만 받는다. */
function isFromShell(event: IpcMainInvokeEvent, window: BrowserWindow): boolean {
  if (window.isDestroyed() || event.sender !== window.webContents) return false
  return event.senderFrame !== null && event.senderFrame === window.webContents.mainFrame
}

function submitAddress(input: string, deps: ShellIpcDeps): Result<null> {
  const { service, views, sites } = deps
  const target = resolveAddressInput(input, sites(), views.activeTab()?.siteId ?? undefined)
  switch (target.kind) {
    case 'site':
      // 다른 계정의 탭에서 그 사이트의 주소를 넣으면 그 계정으로 본다.
      if (views.loadInAccountTab(target.siteId, target.url)) return { ok: true, value: null }
      return service.open(target.siteId, target.url)
    case 'temp':
      views.enterTemp(target.url)
      return { ok: true, value: null }
    case 'search':
      return submitAddress(webSearchUrl(target.query), deps)
    case 'reject':
      return { ok: false, reason: '열 수 없는 주소입니다.' }
  }
}

async function takeCapture(views: ViewManager): Promise<Result<string>> {
  const png = await views.captureActive()
  return png === null
    ? { ok: false, reason: '화면을 캡처하지 못했습니다. 사이트를 연 뒤 다시 시도하세요.' }
    : { ok: true, value: png }
}

function viewHandlers(deps: ShellIpcDeps): Record<string, Handler> {
  const { service, state, views, accounts, theme, capture, report } = deps
  return {
    [SHELL_CHANNEL.getReport]: () => report.build(),
    [SHELL_CHANNEL.copyReport]: (text) => report.copy(text),
    [SHELL_CHANNEL.listAccounts]: (siteId) => accounts.list(text(siteId, 'siteId')),
    [SHELL_CHANNEL.getState]: () => state.snapshot(),
    [SHELL_CHANNEL.setContentBounds]: (bounds) => views.setBounds(toBounds(bounds)),
    [SHELL_CHANNEL.setPaneBounds]: (left, right) =>
      views.setPaneBounds(toBounds(left), toBounds(right)),
    [SHELL_CHANNEL.setOverlayOpen]: (open) => views.setOverlayOpen(flag(open, 'open')),
    [SHELL_CHANNEL.captureSite]: () => views.captureShown(),
    [SHELL_CHANNEL.findInPage]: (input, step) => views.find(text(input, 'text'), toFindStep(step)),
    [SHELL_CHANNEL.stopFind]: () => views.stopFind(),
    [SHELL_CHANNEL.takeCapture]: () => takeCapture(views),
    [SHELL_CHANNEL.copyCapture]: (png) => capture.copy(text(png, 'png')),
    [SHELL_CHANNEL.saveCapture]: (png) => capture.save(text(png, 'png')),
    [SHELL_CHANNEL.getTheme]: () => theme.current(),
    [SHELL_CHANNEL.setTheme]: (next) => theme.choose(isTheme(next) ? next : reject('theme')),
    [SHELL_CHANNEL.hasAccounts]: (siteId) => service.hasAccounts(text(siteId, 'siteId'))
  }
}

function accountHandlers({ accounts }: ShellIpcDeps): Record<string, Handler> {
  return {
    // 계정 정보의 형식과 길이는 service가 검사하고 이유를 돌려준다.
    [SHELL_CHANNEL.saveAccount]: (input) => accounts.save(input),
    [SHELL_CHANNEL.deleteAccount]: (id) => accounts.remove(text(id, 'accountId')),
    [SHELL_CHANNEL.copyUsername]: (id) => accounts.copyUsername(text(id, 'accountId')),
    [SHELL_CHANNEL.copyPassword]: (id) => accounts.copyPassword(text(id, 'accountId'))
  }
}

/** 주소가 실제 북마크에 있는지는 importer가 확인한다. */
function bookmarkHandlers({ bookmarks, siteList }: ShellIpcDeps): Record<string, Handler> {
  return {
    // 파일 경로는 앱 화면에서 받지 않고 main이 창을 띄워 고른다.
    [SHELL_CHANNEL.exportSites]: () => siteList.exportList(),
    [SHELL_CHANNEL.importSites]: () => siteList.importList(),
    [SHELL_CHANNEL.listBookmarks]: () => bookmarks.list(),
    [SHELL_CHANNEL.importBookmarks]: (urls, target) =>
      bookmarks.importUrls(texts(urls, 'urls'), toTarget(target))
  }
}

/** 상태는 설정 창 안에 보이므로 앱 화면의 알림은 그대로 둔다. */
function updateHandlers({ updater, autoStart, agent }: ShellIpcDeps): Record<string, Handler> {
  return {
    [SHELL_CHANNEL.getAgentStatus]: () => agent.status(),
    [SHELL_CHANNEL.setAgentControl]: (enabled) => agent.set(flag(enabled, 'enabled')),
    [SHELL_CHANNEL.resumeAgent]: () => agent.resume(),
    [SHELL_CHANNEL.copyAgentCommand]: () => agent.copyCommand(),
    [SHELL_CHANNEL.getAutoStart]: () => autoStart.status(),
    [SHELL_CHANNEL.setAutoStart]: (enabled) => autoStart.set(flag(enabled, 'enabled')),
    [SHELL_CHANNEL.getUpdateStatus]: () => updater.status(),
    [SHELL_CHANNEL.checkForUpdate]: () => updater.check(),
    [SHELL_CHANNEL.downloadUpdate]: () => updater.download(),
    [SHELL_CHANNEL.installUpdate]: () => updater.install()
  }
}

/** 사용자가 직접 한 동작. 앞서 보여 준 알림은 지운다. */
function commandHandlers(deps: ShellIpcDeps): Record<string, Handler> {
  const { service, state, views, autofill } = deps
  return {
    [SHELL_CHANNEL.openAccountTab]: (siteId, accountId) =>
      service.openAccount(
        text(siteId, 'siteId'),
        accountId === null ? null : text(accountId, 'accountId')
      ),
    [SHELL_CHANNEL.goHome]: () => views.goHome(),
    [SHELL_CHANNEL.openSite]: (siteId, url) => {
      const opened = service.open(
        text(siteId, 'siteId'),
        url === undefined ? undefined : text(url, 'url')
      )
      if (!opened.ok) state.setNotice(opened.reason)
    },
    [SHELL_CHANNEL.openSplit]: (target) => openSplit(toSplitTarget(target), deps),
    [SHELL_CHANNEL.endSplit]: (id) => views.endSplit(text(id, 'tabId')),
    [SHELL_CHANNEL.openCounterpart]: (tabId, siteId, url) => {
      const expected = url === undefined ? undefined : text(url, 'url')
      openCounterpart(text(tabId, 'tabId'), text(siteId, 'siteId'), expected, deps)
    },
    [SHELL_CHANNEL.activateTab]: (id) => views.activate(id === null ? null : text(id, 'tabId')),
    [SHELL_CHANNEL.closeTab]: async (id) => {
      await views.close(text(id, 'tabId'))
    },
    [SHELL_CHANNEL.dragTab]: (id, step) => views.drag(text(id, 'tabId'), toDragStep(step)),
    [SHELL_CHANNEL.placeTab]: (id, before) =>
      views.place(text(id, 'id'), before === null ? null : text(before, 'before')),
    [SHELL_CHANNEL.navigate]: (action) => views.navigate(toAction(action)),
    [SHELL_CHANNEL.submitAddress]: (input) => submitAddress(text(input, 'text'), deps),
    // 사이트 정보의 형식은 저장소가 검사하고 이유를 돌려준다.
    [SHELL_CHANNEL.createSite]: (input) => service.create(input as SiteInput),
    [SHELL_CHANNEL.updateSite]: (id, input, options) =>
      service.update(text(id, 'id'), input as SiteInput, toKeepAccounts(options)),
    [SHELL_CHANNEL.deleteSite]: (id) => service.remove(text(id, 'id')),
    [SHELL_CHANNEL.reorderSites]: (ids) => service.reorder(texts(ids, 'ids')),
    [SHELL_CHANNEL.fillAccount]: (id) => autofill.fill(text(id, 'accountId')),
    [SHELL_CHANNEL.dismissAccountChoice]: () => autofill.dismissAccountChoice(),
    [SHELL_CHANNEL.answerSavePrompt]: (promptId, save) =>
      autofill.answerSavePrompt(text(promptId, 'promptId'), flag(save, 'save')),
    // 알림은 모든 동작 앞에서 지우므로 따로 할 일이 없다.
    [SHELL_CHANNEL.dismissNotice]: () => undefined,
    [SHELL_CHANNEL.setChatSite]: (siteId) =>
      deps.setChatSite(siteId === null ? null : text(siteId, 'siteId'))
  }
}

function screenHandlers({ screens, state }: ShellIpcDeps): Record<string, Handler> {
  return {
    // 요청의 형식과 주소는 service가 검사하고 이유를 돌려준다.
    [SHELL_CHANNEL.saveScreen]: (request) => screens.save(request),
    [SHELL_CHANNEL.removeScreen]: (id) => screens.remove(text(id, 'screenId')),
    [SHELL_CHANNEL.openScreen]: (id) => {
      const opened = screens.open(text(id, 'screenId'))
      if (!opened.ok) state.setNotice(opened.reason)
    }
  }
}

/** 파일 경로는 main만 안다. 화면은 항목의 id만 보낸다. */
function downloadHandlers({ downloads }: ShellIpcDeps): Record<string, Handler> {
  return {
    [SHELL_CHANNEL.getDownloads]: () => downloads.list(),
    [SHELL_CHANNEL.cancelDownload]: (id) => downloads.cancel(text(id, 'downloadId')),
    [SHELL_CHANNEL.openDownload]: (id) => downloads.open(text(id, 'downloadId')),
    [SHELL_CHANNEL.showDownload]: (id) => downloads.reveal(text(id, 'downloadId')),
    [SHELL_CHANNEL.getDownloadThumbnail]: (id) => downloads.thumbnail(text(id, 'downloadId')),
    [SHELL_CHANNEL.clearDownloads]: () => downloads.clear()
  }
}

function notificationHandlers({ notifications, alerts }: ShellIpcDeps): Record<string, Handler> {
  return {
    [SHELL_CHANNEL.getAlerts]: () => alerts.current(),
    [SHELL_CHANNEL.setAlerts]: (next) => alerts.choose(parseAlerts(next)),
    [SHELL_CHANNEL.previewAlert]: () => alerts.preview(),
    [SHELL_CHANNEL.getNotifications]: () => notifications.list(),
    [SHELL_CHANNEL.clearNotifications]: () => notifications.clear()
  }
}

export function registerShellIpc(deps: ShellIpcDeps): void {
  const register = (handlers: Record<string, Handler>, before: () => void): void =>
    Object.entries(handlers).forEach(([channel, handler]) =>
      ipcMain.handle(channel, (event, ...args: unknown[]) => {
        if (!isFromShell(event, deps.window)) throw new Error('허용하지 않은 요청입니다.')
        before()
        return handler(...args)
      })
    )
  register(viewHandlers(deps), () => undefined)
  register(updateHandlers(deps), () => undefined)
  register(downloadHandlers(deps), () => undefined)
  register(notificationHandlers(deps), () => undefined)
  register(commandHandlers(deps), () => deps.state.clearNotices())
  register(accountHandlers(deps), () => deps.state.clearNotices())
  register(screenHandlers(deps), () => deps.state.clearNotices())
  register(bookmarkHandlers(deps), () => deps.state.clearNotices())
}
