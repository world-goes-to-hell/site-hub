import type { Env, Result, Site, SiteInput } from './types'
import { canonicalScope, defaultScope, isPathInScope, matchSite, parseWebUrl } from './url-match'

export type AddressResolution =
  | { kind: 'site'; siteId: string; url: string }
  | { kind: 'temp'; url: string }
  | { kind: 'search'; query: string }
  | { kind: 'reject' }

export type DevCounterpart =
  | { kind: 'one'; siteId: string }
  | { kind: 'list'; siteIds: string[] }
  | { kind: 'none' }

/** '..', '//', 인코딩된 구분 문자처럼 적은 것과 다른 범위가 되는 표기. URL은 탭과 줄바꿈을 지운다. */
const AMBIGUOUS_SCOPE = /[?#;\\\t\r\n]|%2f|%5c|\/\/|(^|\/)(\.|%2e){1,2}(\/|$)/i

function normalizeScope(scope: string, url: string): string | null {
  const trimmed = scope.trim()
  if (!trimmed) return defaultScope(url)
  const rooted = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return AMBIGUOUS_SCOPE.test(rooted) ? null : canonicalScope(rooted)
}

/** 직접 추가할 때와 가져올 때의 기본값. 빈 구분 경로는 주소의 첫 경로로 채운다. */
export const NEW_SITE_DEFAULTS = {
  scope: '',
  color: 'navy',
  favorite: false,
  autoOpen: false,
  notify: false
} as const

function fail<T>(reason: string): Result<T> {
  return { ok: false, reason }
}

export function validateSiteInput(input: SiteInput): Result<SiteInput> {
  const name = input.name.trim()
  if (!name) return fail('이름을 입력하세요.')
  const url = input.url.trim()
  const parsed = /^https?:\/\//i.test(url) ? parseWebUrl(url) : null
  if (!parsed) return fail('http:// 또는 https://로 시작하는 주소를 입력하세요.')
  if (parsed.username || parsed.password) return fail('주소에 아이디나 비밀번호를 넣을 수 없습니다.')
  const scope = normalizeScope(input.scope, url)
  if (scope === null) return fail("구분 경로는 '/a/b' 형태로 입력하세요.")
  if (!isPathInScope(parsed, scope)) return fail('시작 주소가 구분 경로 안에 있어야 합니다.')
  const project = input.project?.trim() || null
  return { ok: true, value: { ...input, name, url, scope, project } }
}

const WEB_SCHEME = /^https?:/i
const BLOCKED_SCHEME = /^(javascript|data|file|vbscript|blob|about|chrome):/i
/** 'host:8080'은 scheme이 아니라 port가 붙은 호스트다. */
const OTHER_SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d+([/?#]|$))/i
const HOST =
  /^(localhost|\[[0-9a-f:.]+\]|(\d{1,3}\.){3}\d{1,3}|([\p{L}\p{N}-]+\.)+(\p{L}{2,}|xn--[a-z0-9-]+))(:\d+)?$/iu
const HOST_WITH_PORT = /^[a-z0-9-]+:\d+$/i

interface AddressScope {
  readonly sites: readonly Site[]
  readonly currentSiteId: string | undefined
}

function authorityOf(text: string): string {
  return text.split(/[/?#\\]/)[0]
}

function openAs(url: string, scope: AddressScope, opensStartPage: boolean): AddressResolution {
  const site = matchSite(url, scope.sites, scope.currentSiteId)
  if (!site) return { kind: 'temp', url }
  return { kind: 'site', siteId: site.id, url: opensStartPage ? site.url : url }
}

/** scheme을 적지 않으면 같은 host에 등록한 scheme을 쓴다. https 등록이 있으면 https다. */
function registeredScheme(host: string, sites: readonly Site[]): 'http' | 'https' {
  const protocols = sites.flatMap((site) => {
    const url = parseWebUrl(site.url)
    return url && url.host === parseWebUrl(`${url.protocol}//${host}`)?.host ? [url.protocol] : []
  })
  return protocols.includes('http:') && !protocols.includes('https:') ? 'http' : 'https'
}

function resolveWebUrl(text: string, scope: AddressScope): AddressResolution {
  const parsed = parseWebUrl(text)
  if (!parsed || parsed.username || parsed.password) return { kind: 'reject' }
  return openAs(parsed.href, scope, false)
}

function resolveBareAddress(text: string, scope: AddressScope): AddressResolution {
  const authority = authorityOf(text)
  const search: AddressResolution = { kind: 'search', query: text }
  if (!HOST.test(authority) && !HOST_WITH_PORT.test(authority)) return search
  const parsed = parseWebUrl(`${registeredScheme(authority, scope.sites)}://${text}`)
  return parsed ? openAs(parsed.href, scope, text === authority) : search
}

/** 같은 주소를 여러 번 등록했으면 currentSiteId의 사이트를 먼저 고른다. */
export function resolveAddressInput(
  text: string,
  sites: readonly Site[],
  currentSiteId?: string
): AddressResolution {
  const scope: AddressScope = { sites, currentSiteId }
  const input = text.trim()
  if (!input || BLOCKED_SCHEME.test(input)) return { kind: 'reject' }
  if (WEB_SCHEME.test(input)) return resolveWebUrl(input, scope)
  if (/\s/.test(input)) return { kind: 'search', query: input }
  if (OTHER_SCHEME.test(input)) return { kind: 'reject' }
  return resolveBareAddress(input, scope)
}

/** 주소가 아닌 글자를 웹에서 찾는 주소. */
export function webSearchUrl(query: string): string {
  return `https://www.google.com/search?${new URLSearchParams({ q: query.trim() })}`
}

/** from 환경의 siteId와 같은 프로젝트인 to 환경의 사이트. 이름이 같은 것이 하나면 그것이다. */
function counterpartOf(
  siteId: string,
  sites: readonly Site[],
  from: Env,
  to: Env
): DevCounterpart {
  const self = sites.find((site) => site.id === siteId)
  if (!self || self.env !== from || self.project === null) return { kind: 'none' }
  const others = sites
    .filter((site) => site.env === to && site.project === self.project)
    .sort((x, y) => x.order - y.order)
  if (others.length === 0) return { kind: 'none' }
  const sameName = others.filter((site) => site.name === self.name)
  return sameName.length === 1
    ? { kind: 'one', siteId: sameName[0].id }
    : { kind: 'list', siteIds: others.map((site) => site.id) }
}

export function findDevCounterpart(siteId: string, sites: readonly Site[]): DevCounterpart {
  return counterpartOf(siteId, sites, 'prod', 'dev')
}

export function findProdCounterpart(siteId: string, sites: readonly Site[]): DevCounterpart {
  return counterpartOf(siteId, sites, 'dev', 'prod')
}

/** 해석할 수 없으면 바뀐 것으로 본다. 저장한 비밀번호가 새 서버로 가지 않게 한다. */
export function isOriginChange(before: string, after: string): boolean {
  const from = parseWebUrl(before)
  const to = parseWebUrl(after)
  return !from || !to || from.origin !== to.origin
}
