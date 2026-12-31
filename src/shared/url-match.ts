import type { Env, Site } from './types'

const UNRESERVED = /^[A-Za-z0-9\-._~]$/
/** ';jsessionid=…' 같은 경로 매개변수. '..;'는 떼면 '..'가 되므로 남긴다. */
const PATH_PARAMS = /(?<!\/(?:\.|%2e){1,2});[^/]*/gi

/** http(s) 주소만 해석한다. blob:, file: 등은 origin 비교에 쓸 수 없다. */
export function parseWebUrl(url: string): URL | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed : null
  } catch {
    return null
  }
}

function trimSlash(path: string): string {
  return path.replace(/\/+$/, '') || '/'
}

/** 경로 매개변수를 떼고 뜻이 같은 표기를 하나로 맞춘다(RFC 3986). 그 밖의 %XX는 대문자로 남긴다. */
function canonicalPath(pathname: string): string {
  const path = pathname.replace(PATH_PARAMS, '').replace(/%[0-9a-f]{2}/gi, (code) => {
    const char = String.fromCharCode(parseInt(code.slice(1), 16))
    return UNRESERVED.test(char) ? char : code.toUpperCase()
  })
  return trimSlash(path)
}

/**
 * 서버가 가장 느슨하게 읽었을 때의 경로. 경로 매개변수(;)를 떼고, %XX를 풀고,
 * 겹친 '/'와 '..'를 정리하며, 대소문자를 구분하지 않는다.
 * 자동 입력을 막고 운영 경고를 띄우는 데에만 쓴다. 이 결과만으로 입력을 허용하지 않는다.
 */
function serverPath(pathname: string): string {
  const decoded = pathname
    .replace(/;[^/]*/g, '')
    .replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
  const segments = decoded.split(/[/\\]/).reduce<readonly string[]>((done, segment) => {
    if (segment === '' || segment === '.') return done
    return segment === '..' ? done.slice(0, -1) : [...done, segment]
  }, [])
  return `/${segments.join('/')}`.toLowerCase()
}

/** 구분 경로를 URL의 pathname과 같은 표기로 바꾼다. */
export function canonicalScope(scope: string): string {
  const holder = new URL('http://scope.invalid')
  holder.pathname = scope
  return canonicalPath(holder.pathname)
}

function isWithin(path: string, scope: string): boolean {
  return scope === '/' || path === scope || path.startsWith(`${scope}/`)
}

export function isPathInScope(url: URL, scope: string): boolean {
  return isWithin(canonicalPath(url.pathname), canonicalScope(scope))
}

export function defaultScope(url: string): string {
  const parsed = parseWebUrl(url)
  if (!parsed) return '/'
  const first = canonicalPath(parsed.pathname).split('/').find(Boolean)
  if (!first || /\.|%2F|%5C/.test(first)) return '/'
  return `/${first}`
}

type PathReader = (pathname: string) => string

/** 적힌 대로 읽기와 서버식 읽기. */
const READINGS: readonly PathReader[] = [canonicalPath, serverPath]

function bestMatch(
  url: URL,
  sites: readonly Site[],
  currentSiteId: string | undefined,
  read: PathReader
): Site | null {
  const path = read(url.pathname)
  const candidates = sites
    .flatMap((site) => {
      if (parseWebUrl(site.url)?.origin !== url.origin) return []
      const scope = read(canonicalScope(site.scope))
      return isWithin(path, scope) ? [{ site, length: scope.length }] : []
    })
    .sort(
      (x, y) =>
        y.length - x.length ||
        Number(y.site.id === currentSiteId) - Number(x.site.id === currentSiteId) ||
        x.site.order - y.site.order
    )
  return candidates[0]?.site ?? null
}

export function matchSite(
  url: string,
  sites: readonly Site[],
  currentSiteId?: string
): Site | null {
  const parsed = parseWebUrl(url)
  return parsed ? bestMatch(parsed, sites, currentSiteId, canonicalPath) : null
}

/** http로 등록한 사이트를 서버가 https로 넘긴 경우. 더 안전한 쪽으로 바뀐 같은 호스트만 인정한다. */
function followUpgrade(site: Site, url: URL): Site {
  const registered = parseWebUrl(site.url)
  const isUpgrade =
    registered?.protocol === 'http:' &&
    url.protocol === 'https:' &&
    registered.port === '' &&
    url.port === '' &&
    registered.hostname === url.hostname
  return isUpgrade ? { ...site, url: url.origin } : site
}

/**
 * 현재 사이트의 저장 계정을 이 주소에 입력해도 되는지 판정한다.
 * 주소의 경로를 적힌 대로 읽어도, 서버식으로 읽어도 다른 항목의 것이 아니어야 한다.
 */
export function canAutofill(url: string, currentSiteId: string, sites: readonly Site[]): boolean {
  const parsed = parseWebUrl(url)
  if (!parsed) return false
  const reached = sites.map((site) => followUpgrade(site, parsed))
  const current = reached.find((site) => site.id === currentSiteId)
  if (!current || parseWebUrl(current.url)?.origin !== parsed.origin) return false
  return READINGS.every((read) => {
    const owner = bestMatch(parsed, reached, currentSiteId, read)
    return owner === null || owner.id === currentSiteId
  })
}

/**
 * 이 주소가 어느 항목의 것인지 적힌 대로 읽은 답과 서버식으로 읽은 답을 차례로 준다.
 * 탭의 사이트로 대신하지 않으므로, 등록하지 않은 주소는 null이다. 웹 주소가 아니면 빈 목록이다.
 */
export function ownersOf(url: string, sites: readonly Site[]): readonly (Site | null)[] {
  const parsed = parseWebUrl(url)
  if (!parsed) return []
  const reached = sites.map((site) => followUpgrade(site, parsed))
  return READINGS.map((read) => bestMatch(parsed, reached, undefined, read))
}

/** 어느 한 읽기로라도 운영 사이트의 구분 경로 안인지 본다. 더 긴 경로의 항목은 따지지 않는다. */
function isInsideProd(url: URL, sites: readonly Site[]): boolean {
  const prods = sites.filter((site) => site.env === 'prod')
  return READINGS.some((read) => bestMatch(url, prods, undefined, read) !== null)
}

/** 등록하지 않은 화면. 개발 탭이 다른 origin으로 나갔으면 그곳이 개발인지 알 수 없다. */
function unmatchedEnv(url: URL | null, tabSite: Site | undefined): Env {
  if (!tabSite) return 'common'
  const left = url !== null && parseWebUrl(tabSite.url)?.origin !== url.origin
  return left && tabSite.env === 'dev' ? 'common' : tabSite.env
}

/**
 * 어느 한 읽기로라도 운영 사이트면 'prod'다. 운영 경고를 놓치지 않는 쪽을 택한다.
 * 운영 사이트 안의 경로를 공통으로 따로 등록해도 운영이다. 개발로 등록한 더 긴 경로는 개발이다.
 */
export function screenEnv(url: string, tabSiteId: string | null, sites: readonly Site[]): Env {
  const parsed = parseWebUrl(url)
  const owners = parsed
    ? READINGS.map((read) => bestMatch(parsed, sites, tabSiteId ?? undefined, read))
    : []
  if (owners.some((owner) => owner?.env === 'prod')) return 'prod'
  const isCommon = owners.some((owner) => owner?.env === 'common')
  if (parsed && isCommon && isInsideProd(parsed, sites)) return 'prod'
  return owners[0]?.env ?? unmatchedEnv(parsed, sites.find((site) => site.id === tabSiteId))
}
