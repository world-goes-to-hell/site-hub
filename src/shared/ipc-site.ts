/** 사이트 화면의 preload와 main이 주고받는 채널. 앱 화면의 preload에서는 쓰지 않는다. */
export const SITE_CHANNEL = {
  /** site -> main. 로그인 입력칸이 보인다는 사실만 알린다. */
  formFound: 'site:form-found',
  /** site -> main. 알렸던 로그인 입력칸이 사라졌다. */
  formGone: 'site:form-gone',
  /** site -> main. 사용자가 로그인을 시도한 값(Credential). */
  submitted: 'site:submitted',
  /** main -> site. 채울 값(Credential)과 조건(FillOptions). */
  fill: 'site:fill'
} as const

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
