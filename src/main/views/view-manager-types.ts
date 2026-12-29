import type { BrowserWindow, Session, WebContents } from 'electron'
import type { ContentBounds, FindResult, FindStep, TabDragStep, TabDrop, TabState } from '../../shared/ipc-shell'
import type { SplitPair, SplitTarget } from '../../shared/split-view'
import type { TabSession } from '../../shared/tab-session'
import type { Site } from '../../shared/types'
import type { SiteContents, SiteTab } from '../autofill/controller'
import type { Shortcut } from '../shortcuts'
import type { ViewPlace } from './chat-dock'
import type { PageCommand, ZoomDeps } from './page-commands'
import type { PickedAccount } from './tab-profile'

export interface ViewManagerDeps {
  readonly window: BrowserWindow
  sites(): readonly Site[]
  onChange(): void
  readonly zoom: Pick<ZoomDeps, 'saved' | 'save'>
  /** 보고 있는 탭에서 찾은 결과. */
  onFound(result: FindResult): void
  /** 떼어 낸 탭이나 새 창을 탭 줄 위로 끌고 왔다. 벗어나면 null이다. */
  onTabDrop(drop: TabDrop | null): void
  onShortcut(shortcut: Shortcut): void
  onNotice(notice: string): void
  /** 탭이나 팝업의 화면이 이동했다. 문서가 바뀌지 않은 이동이면 sameDocument가 true다. */
  onNavigated(screenId: string, url: string, sameDocument: boolean): void
  /** 새 창으로 열려던 주소가 다른 등록 사이트의 것이다. */
  onOpenSite(siteId: string, url: string): void
  onOpenExternal(url: string): void
  /** 로그인 공간을 쓰기 전에 부른다. siteId가 null이면 임시 탭이다. */
  protect(target: Session, siteId: string | null, quiet?: boolean): void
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
  /** 이미 열려 있으면 그 탭으로 이동한다. 떼어 낸 탭이면 그 창이 앞으로 나온다. */
  openSite(site: Site, url?: string): void
  /** 탭만 만들고 활성 탭은 바꾸지 않는다. */
  openInBackground(site: Site): void
  openTemp(url: string): void
  /** 로그인 공간을 따로 쓰는 탭. 같은 계정의 탭이 있으면 그 탭으로 간다. */
  openAccount(site: Site, account: PickedAccount | null): void
  /** 보고 있는 탭에서 그 사이트의 등록한 주소를 연다. */
  goHome(): void
  /** 다른 계정으로 연 탭이나 그 팝업이다. */
  isAccountScreen(contents: SiteContents): boolean
  /** 보고 있는 탭이 그 사이트의 계정 탭이면 그 탭에서 열고 true다. */
  loadInAccountTab(siteId: string, url: string): boolean
  /** 지우거나 아이디를 바꾼 계정의 탭을 묻지 않고 닫고 로그인 정보를 지운다. */
  closeAccount(accountId: string): void
  /** 주소줄에 입력한, 등록하지 않은 주소. 임시 탭을 보고 있으면 그 탭에서 연다. */
  enterTemp(url: string): void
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
  navigate(action: PageCommand): void
  /** 보고 있는 탭을 탭 줄에서 한 칸 옮긴다. */
  moveTab(step: -1 | 1): void
  /** 탭을 끌어 새 창으로 떼어 내고, 그 창을 마우스에 맞춰 옮긴다. */
  drag(tabId: string, step: TabDragStep): void
  /** 탭을 before의 앞에, null이면 맨 끝에 놓는다. 떼어 낸 탭이나 새 창이면 탭 줄로 가져온다. */
  place(id: string, before: string | null): void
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
  /** 사용자가 지금 보고 있는 탭의 화면이다. 그 화면이 있는 창이 앞에 있어야 한다. */
  isWatched(contents: SiteContents): boolean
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
