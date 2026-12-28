import type { Site } from '../../shared/types'
import { matchSite, parseWebUrl } from '../../shared/url-match'
import { isSameOrganization } from './same-site'

export interface WindowOpenRequest {
  readonly url: string
  readonly frameName: string
  readonly disposition: string
  readonly hasPostBody: boolean
}

export type WindowOpenDecision =
  /** 같은 로그인 공간을 쓰는 앱 안의 새 창. */
  | { kind: 'child' }
  | { kind: 'site-tab'; siteId: string }
  /** PC의 기본 브라우저나 메일 프로그램. */
  | { kind: 'external' }
  | { kind: 'deny' }

const EXTERNAL_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:', 'mailto:'])

/** 사이트가 먼저 빈 창을 열고 나중에 내용을 채우는 경우. 주소 없이 열면 url이 비어 있다. */
function isBlank(url: string): boolean {
  return url === '' || /^about:blank(?:[?#]|$)/.test(url)
}

/** 페이지가 만든 화면(blob)이면 만든 페이지의 origin. 그 밖에는 null이다. */
function blobOrigin(url: string): string | null {
  const parsed = URL.parse(url)
  return parsed?.protocol === 'blob:' ? (parseWebUrl(parsed.pathname)?.origin ?? null) : null
}

/** 위에서 먼저 맞는 것을 쓴다. 'child'라도 그 주소로 이동해도 되는지는 isNavigationAllowed로 본다. */
export function decideWindowOpen(
  { url, frameName, disposition, hasPostBody }: WindowOpenRequest,
  currentSiteId: string | null,
  currentUrl: string,
  sites: readonly Site[]
): WindowOpenDecision {
  const isNamed = frameName !== '' && frameName !== '_blank'
  if (isBlank(url) || hasPostBody || isNamed || disposition === 'new-window') return { kind: 'child' }
  const owner = matchSite(url, sites, currentSiteId ?? undefined)
  if (owner && owner.id !== currentSiteId) return { kind: 'site-tab', siteId: owner.id }
  const target = parseWebUrl(url)
  const targetOrigin = target?.origin ?? blobOrigin(url)
  const isSameOrigin = targetOrigin !== null && targetOrigin === parseWebUrl(currentUrl)?.origin
  if (isSameOrigin || (target && isSameOrganization(target, sites))) return { kind: 'child' }
  const scheme = URL.parse(url)?.protocol ?? ''
  return { kind: EXTERNAL_SCHEMES.has(scheme) ? 'external' : 'deny' }
}

/**
 * 빠른 채팅 창의 링크. 다른 origin의 링크는 앱의 탭에서 연다.
 * 로그인·결제처럼 페이지가 창을 직접 다루는 경우(이름, 크기, POST, 빈 창)는 탭과 같이 새 창이다.
 */
export function decidePanelOpen(
  request: WindowOpenRequest,
  currentSiteId: string | null,
  currentUrl: string,
  sites: readonly Site[]
): WindowOpenDecision | { kind: 'tab' } {
  const decided = decideWindowOpen(request, currentSiteId, currentUrl, sites)
  const { url, frameName, disposition, hasPostBody } = request
  const target = parseWebUrl(url)
  if (!target || decided.kind === 'site-tab') return decided
  if (decided.kind === 'external') return { kind: 'tab' }
  const scripted = hasPostBody || disposition === 'new-window' || (frameName !== '' && frameName !== '_blank')
  const elsewhere = target.origin !== parseWebUrl(currentUrl)?.origin
  return !scripted && elsewhere ? { kind: 'tab' } : decided
}

/**
 * 화면 전체가 이동해도 되는 주소인지 본다. 빈 화면은 팝업에만 허용한다.
 * blob은 currentUrl(띄우거나 이동하는 화면의 웹 주소)과 같은 origin이 만든 것만 허용한다.
 */
export function isNavigationAllowed(url: string, isPopup: boolean, currentUrl: string): boolean {
  if (parseWebUrl(url) !== null || (isPopup && isBlank(url))) return true
  const origin = blobOrigin(url)
  return origin !== null && origin === parseWebUrl(currentUrl)?.origin
}

export function isMailLink(url: string): boolean {
  return URL.parse(url)?.protocol === 'mailto:'
}

/** 부를 때마다 지금 해도 되는지 돌려준다. 허용한 뒤 intervalMs 동안은 false다. */
export function createRateLimit(intervalMs: number, now: () => number = Date.now): () => boolean {
  let allowedAt = -Infinity
  return () => {
    if (now() - allowedAt < intervalMs) return false
    allowedAt = now()
    return true
  }
}
