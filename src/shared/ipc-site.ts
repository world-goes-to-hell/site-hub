/** 사이트 화면의 preload와 main이 주고받는 채널. 앱 화면의 preload에서는 쓰지 않는다. */
export const SITE_CHANNEL = {
  /** site -> main. 로그인 입력칸이 보인다는 사실만 알린다. */
  formFound: 'site:form-found',
  /** site -> main. 알렸던 로그인 입력칸이 사라졌다. */
  formGone: 'site:form-gone',
  /** site -> main. 사용자가 로그인을 시도한 값(Credential). */
  submitted: 'site:submitted',
  /** site -> main. 페이지가 쓰지 않은 단축키(PageKey). */
  pageKey: 'site:page-key',
  /** main -> site. 채울 값(Credential)과 조건(FillOptions). */
  fill: 'site:fill',
  /** site -> main. 페이지가 넘긴 새 메시지와, 읽은 방. */
  alert: 'site:alert',
  dismissAlert: 'site:dismiss-alert',
  /** site -> main. 페이지가 onNotificationClick을 불러, 누른 알림을 받을 수 있다. */
  clickReady: 'site:click-ready',
  /** main -> site. 사용자가 누른 알림의 방과 메시지 id. */
  openRoom: 'site:open-room'
} as const

/** 임시 탭의 preload에 넘긴다. 페이지에 window.siteHub를 주지 않는다. */
export const TEMP_TAB_ARG = '--site-hub-temp-tab'

/** 화면에서 눌렀고 페이지가 쓰지 않은 키. */
export interface PageKey {
  readonly code: string
  readonly control: boolean
  readonly alt: boolean
  readonly shift: boolean
  readonly repeat: boolean
}

/** 페이지의 window.siteHub. 등록한 사이트의 최상위 화면에만 있다. */
export interface SiteHubApi {
  readonly version: 1
  /** 새 메시지를 알린다. 값의 형식과 보낸 화면은 main이 확인한다. */
  notify(message: unknown): void
  /** 다른 곳에서 읽은 방의 알림을 내린다. */
  dismiss(room: unknown): void
  /** 알림을 누르면 한 화면에서만 부른다. 페이지가 그 방의 메시지로 간다. */
  onNotificationClick(callback: (room: string, id: string) => void): void
}

export interface Credential {
  readonly username: string
  readonly password: string
}

export interface FillOptions {
  /** main이 입력해도 된다고 판정한 주소. 그 사이에 다른 화면으로 바뀌었으면 채우지 않는다. */
  readonly url: string
  /** 사용자가 계정을 직접 골랐을 때만 true. 이미 입력한 값을 바꿔도 된다. */
  readonly overwrite: boolean
}

/** 같은 화면인지 비교하는 값. 검색 조건('?' 뒤)만 바뀐 것은 같은 화면으로 본다. */
export function screenKey(url: string): string {
  const parsed = URL.parse(url)
  return parsed ? `${parsed.origin}${parsed.pathname}${parsed.hash}` : url
}
