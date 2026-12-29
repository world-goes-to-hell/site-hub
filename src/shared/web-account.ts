import type { Site } from './types'
import { parseWebUrl } from './url-match'

/** 등록하지 않은 주소의 계정은 사이트 id 대신 로그인한 화면의 origin에 붙인다. */
const PREFIX = 'web:'

function isRegistered(origin: string, sites: readonly Site[]): boolean {
  return sites.some((site) => parseWebUrl(site.url)?.origin === origin)
}

/** 등록하지 않은 origin의 계정이면 그 origin. 등록한 사이트의 id이거나 형식이 다르면 null이다. */
export function webOriginOf(siteId: string): string | null {
  if (!siteId.startsWith(PREFIX)) return null
  const origin = siteId.slice(PREFIX.length)
  return parseWebUrl(origin)?.origin === origin ? origin : null
}

/** 등록하지 않은 주소의 계정을 붙일 id. 웹 주소가 아니거나 등록한 사이트와 origin이 같으면 null이다. */
export function webAccountId(url: string, sites: readonly Site[]): string | null {
  const origin = parseWebUrl(url)?.origin
  return origin && !isRegistered(origin, sites) ? `${PREFIX}${origin}` : null
}

/** 계정 창과 저장 띠에 사이트처럼 보여 줄 값. */
export function webAccountSite(siteId: string): Site | null {
  const origin = webOriginOf(siteId)
  if (origin === null) return null
  return {
    id: siteId,
    name: new URL(origin).host,
    url: origin,
    scope: '/',
    project: null,
    env: 'common',
    color: 'gray',
    favorite: false,
    autoOpen: false,
    notify: false,
    order: 0
  }
}
