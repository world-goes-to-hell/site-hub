import type { AlertSettings } from './alerts'
import type { SplitPair, SplitTarget } from './split-view'
import type { Theme } from './theme'
import type {
  AccountInput,
  AccountSummary,
  BookmarkList,
  Env,
  ImportReport,
  ImportTarget,
  Result,
  Site,
  SiteInput
} from './types'

export interface TabState {
  readonly id: string
  /** null이면 등록하지 않은 주소를 연 임시 탭이다. */
  readonly siteId: string | null
  readonly title: string
  readonly url: string
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly loading: boolean
  readonly insecure: boolean
  readonly screenEnv: Env
  /** 임시 탭의 아이콘(data URL). 등록한 사이트의 아이콘은 AppState.icons에 있다. */
  readonly icon?: string
  /** 화면을 열지 못했거나 멈춘 이유. 있는 동안 사이트 화면을 숨기고 앱 화면이 대신 보여 준다. */
  readonly loadError: string | null
  /** 화면 배율(%). */
  readonly zoom: number
}

export interface SavePrompt {
  /** 답할 때 돌려준다. 그 사이에 바뀐 제안에 답하지 않게 한다. */
  readonly id: string
  readonly siteId: string
  readonly username: string
  readonly kind: 'new' | 'changed'
  /** 'changed'일 때 저장해 둔 계정의 표시 이름. */
  readonly label?: string
}

/** 저장한 계정이 2개 이상인 로그인 화면에서 고를 계정. */
export interface AccountChoice {
  readonly siteId: string
  readonly accounts: readonly AccountSummary[]
}

export interface AppState {
  readonly sites: readonly Site[]
  readonly tabs: readonly TabState[]
  /** null이면 홈이다. */
  readonly activeTabId: string | null
  /** 나란히 놓은 두 탭. 둘 중 하나를 볼 때 함께 보인다. */
  readonly split: SplitPair | null
  readonly savePrompt: SavePrompt | null
  readonly accountChoice: AccountChoice | null
  readonly notice: string | null
  /** 빠른 채팅으로 고른 사이트. */
  readonly chatSiteId: string | null
  /** 사이트 id마다의 안 읽은 수. 없으면 0이다. */
  readonly unread: Readonly<Record<string, number>>
  /** 사이트 id마다의 아이콘(data URL). 없으면 이름 첫 글자를 보여 준다. */
  readonly icons: Readonly<Record<string, string>>
}

export interface ContentBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type NavigateAction =
  | 'back'
  | 'forward'
  | 'reload'
  | 'hard-reload'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'devtools'
export type ShortcutName = 'search' | 'close-tab' | 'find' | 'capture'

/** first는 새 글자를 찾기 시작하는 것이다. */
export type FindStep = 'first' | 'next' | 'previous'

export interface FindResult {
  readonly matches: number
  /** 지금 가리키는 것의 순서. 1부터 센다. */
  readonly active: number
}

export type UpdatePhase =
  | 'unconfigured'
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'latest'
  | 'failed'

/** 설정 창에 보여 주는 앱 버전과 업데이트 상태. */
export interface UpdateStatus {
  readonly appVersion: string
  readonly phase: UpdatePhase
  /** 상태 줄의 문구. */
  readonly message: string
}

export interface UpdateSiteOptions {
  /** 주소의 origin이 바뀔 때 저장한 계정을 남긴다. 기본값은 false(삭제)다. */
  readonly keepAccounts?: boolean
}

/** 앱 화면의 window.hub. */
export interface ShellApi {
  getState(): Promise<AppState>
  onStateChanged(callback: (state: AppState) => void): () => void
  openSite(siteId: string, url?: string): Promise<void>
  activateTab(tabId: string | null): Promise<void>
  closeTab(tabId: string): Promise<void>
  navigate(action: NavigateAction): Promise<void>
  submitAddress(text: string): Promise<Result<null>>
  /** 보고 있는 탭에서 글자를 찾는다. 결과는 onFindResult로 온다. */
  findInPage(text: string, step: FindStep): Promise<void>
  stopFind(): Promise<void>
  onFindResult(callback: (result: FindResult) => void): () => void
  setContentBounds(bounds: ContentBounds): Promise<void>
  /** 사이트 화면은 앱 화면 위에 그려진다. 검색 창, 대화상자, 드롭다운을 열 때 true로 부른다. */
  setOverlayOpen(open: boolean): Promise<void>
  /** 보이는 사이트 화면의 지금 모습(탭 id마다). 숨기기 전에 받아 그 자리에 깔아 둔다. */
  captureSite(): Promise<Readonly<Record<string, string>>>
  /** 보고 있는 탭 옆에 다른 탭이나 사이트를 놓는다. */
  openSplit(target: SplitTarget): Promise<void>
  /** 나란히 보기를 끝내고 이 탭만 본다. */
  endSplit(tabId: string): Promise<void>
  setPaneBounds(left: ContentBounds, right: ContentBounds): Promise<void>
  /** 빠른 채팅으로 열 사이트. null이면 사용 안 함. */
  /** 보고 있는 사이트 화면을 원래 크기로 찍은 그림(PNG data URL). */
  takeCapture(): Promise<Result<string>>
  copyCapture(png: string): Promise<Result<boolean>>
  /** 저장할 곳 고르기를 취소하면 false다. */
  saveCapture(png: string): Promise<Result<boolean>>
  getTheme(): Promise<Theme>
  setTheme(theme: Theme): Promise<void>
  getAlerts(): Promise<AlertSettings>
  setAlerts(alerts: AlertSettings): Promise<void>
  /** 지금 설정으로 알림을 하나 띄운다. */
  previewAlert(): Promise<void>
  setChatSite(siteId: string | null): Promise<Result<null>>
  createSite(input: SiteInput): Promise<Result<Site>>
  updateSite(id: string, input: SiteInput, options?: UpdateSiteOptions): Promise<Result<Site>>
  deleteSite(id: string): Promise<Result<null>>
  reorderSites(ids: readonly string[]): Promise<Result<null>>
  /** Chrome의 북마크 파일만 읽는다. */
  listBookmarks(): Promise<Result<BookmarkList>>
  /** main이 북마크를 다시 읽어, 거기 있는 주소만 등록한다. */
  importBookmarks(urls: readonly string[], target: ImportTarget): Promise<Result<ImportReport>>
  /** 저장한 계정이 있는지만 알려 준다. 아이디나 비밀번호는 돌려주지 않는다. */
  hasAccounts(siteId: string): Promise<boolean>
  /** 비밀번호는 어느 응답에도 들어 있지 않다. */
  listAccounts(siteId: string): Promise<Result<readonly AccountSummary[]>>
  saveAccount(input: AccountInput): Promise<Result<AccountSummary>>
  deleteAccount(accountId: string): Promise<Result<null>>
  copyUsername(accountId: string): Promise<Result<null>>
  /** main이 직접 클립보드에 넣고 30초 뒤에 지운다. */
  copyPassword(accountId: string): Promise<Result<null>>
  /** 보고 있는 로그인 화면에 저장한 계정을 채운다. 이미 입력한 값은 바뀐다. */
  fillAccount(accountId: string): Promise<Result<null>>
  /** 계정 고르기 띠를 닫는다. */
  dismissAccountChoice(): Promise<void>
  answerSavePrompt(promptId: string, save: boolean): Promise<Result<null>>
  dismissNotice(): Promise<void>
  onShortcut(callback: (name: ShortcutName) => void): () => void
  getUpdateStatus(): Promise<UpdateStatus>
  onUpdateStatus(callback: (status: UpdateStatus) => void): () => void
  checkForUpdate(): Promise<void>
  /** 저장한 사이트 수. 파일 고르기를 취소하면 null이다. */
  exportSites(): Promise<Result<number | null>>
  importSites(): Promise<Result<ImportReport | null>>
  getAutoStart(): Promise<AutoStartStatus>
  setAutoStart(enabled: boolean): Promise<Result<AutoStartStatus>>
  getDownloads(): Promise<readonly DownloadEntry[]>
  onDownloads(callback: (list: readonly DownloadEntry[]) => void): () => void
  cancelDownload(id: string): Promise<void>
  openDownload(id: string): Promise<Result<null>>
  showDownload(id: string): Promise<Result<null>>
  clearDownloads(): Promise<void>
  getNotifications(): Promise<readonly NotificationEntry[]>
  onNotifications(callback: (list: readonly NotificationEntry[]) => void): () => void
  clearNotifications(): Promise<void>
  /** 찾은 새 버전이 있을 때만 내려받는다. */
  downloadUpdate(): Promise<void>
  /** 내려받은 업데이트가 있을 때만 앱을 끝내고 설치한다. */
  installUpdate(): Promise<void>
}

export interface AutoStartStatus {
  /** 설치한 앱에서만 true다. */
  readonly supported: boolean
  readonly enabled: boolean
}

export type DownloadStatus = 'progressing' | 'done' | 'cancelled' | 'failed'

export interface DownloadEntry {
  readonly id: string
  readonly name: string
  readonly status: DownloadStatus
  readonly received: number
  /** 크기를 모르면 0이다. */
  readonly total: number
  /** 여기에서 바로 열어도 되는 형식이다. */
  readonly canOpen: boolean
}

export interface NotificationEntry {
  readonly id: string
  readonly siteId: string
  /** 그때의 안 읽은 수다. */
  readonly count: number
  /** epoch 밀리초. */
  readonly time: number
}

/** 앱 화면이 main에 요청하는 채널. */
export const SHELL_CHANNEL = {
  getState: 'shell:get-state',
  openSite: 'shell:open-site',
  activateTab: 'shell:activate-tab',
  closeTab: 'shell:close-tab',
  navigate: 'shell:navigate',
  submitAddress: 'shell:submit-address',
  findInPage: 'shell:find-in-page',
  stopFind: 'shell:stop-find',
  setContentBounds: 'shell:set-content-bounds',
  setOverlayOpen: 'shell:set-overlay-open',
  captureSite: 'shell:capture-site',
  openSplit: 'shell:open-split',
  endSplit: 'shell:end-split',
  setPaneBounds: 'shell:set-pane-bounds',
  takeCapture: 'shell:take-capture',
  copyCapture: 'shell:copy-capture',
  saveCapture: 'shell:save-capture',
  getTheme: 'shell:get-theme',
  setTheme: 'shell:set-theme',
  getAlerts: 'shell:get-alerts',
  setAlerts: 'shell:set-alerts',
  previewAlert: 'shell:preview-alert',
  setChatSite: 'shell:set-chat-site',
  createSite: 'shell:create-site',
  updateSite: 'shell:update-site',
  deleteSite: 'shell:delete-site',
  reorderSites: 'shell:reorder-sites',
  listBookmarks: 'shell:list-bookmarks',
  importBookmarks: 'shell:import-bookmarks',
  hasAccounts: 'shell:has-accounts',
  fillAccount: 'shell:fill-account',
  listAccounts: 'shell:list-accounts',
  saveAccount: 'shell:save-account',
  deleteAccount: 'shell:delete-account',
  copyUsername: 'shell:copy-username',
  copyPassword: 'shell:copy-password',
  dismissAccountChoice: 'shell:dismiss-account-choice',
  answerSavePrompt: 'shell:answer-save-prompt',
  dismissNotice: 'shell:dismiss-notice',
  getUpdateStatus: 'shell:get-update-status',
  checkForUpdate: 'shell:check-for-update',
  exportSites: 'shell:export-sites',
  importSites: 'shell:import-sites',
  getAutoStart: 'shell:get-auto-start',
  setAutoStart: 'shell:set-auto-start',
  getDownloads: 'shell:get-downloads',
  cancelDownload: 'shell:cancel-download',
  openDownload: 'shell:open-download',
  showDownload: 'shell:show-download',
  clearDownloads: 'shell:clear-downloads',
  getNotifications: 'shell:get-notifications',
  clearNotifications: 'shell:clear-notifications',
  downloadUpdate: 'shell:download-update',
  installUpdate: 'shell:install-update'
} as const

/** main이 앱 화면에 보내는 채널. */
export const SHELL_EVENT = {
  stateChanged: 'state:changed',
  shortcut: 'shortcut',
  findResult: 'find:result',
  updateStatus: 'update:status',
  notifications: 'notifications:changed',
  downloads: 'downloads:changed'
} as const

declare global {
  interface Window {
    /** 앱 화면에만 있다. 사이트 화면에는 노출하지 않는다. */
    readonly hub: ShellApi
  }
}
