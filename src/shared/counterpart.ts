import { isSecretName } from './secret-names'
import type { Env, Site } from './types'
import { canonicalScope, isPathInScope, matchSite, parseWebUrl } from './url-match'

/** 인코딩한 구분 문자와 '..;'은 서버마다 다른 경로로 읽는다. */
const AMBIGUOUS_PATH = /%2f|%5c|(^|\/)(\.|%2e){1,2};/i

/** 상대 환경에서 열 곳. url이 없으면 그 사이트를 그대로 연다. */
export interface CounterpartDestination {
  readonly siteId: string
  readonly url?: string
}

interface ShownTab {
  readonly siteId: string | null
  readonly url: string
  readonly screenEnv: Env
  /** 새 창에서 옮겨 온 탭. 사이트를 열 때 고르는 탭이 아니다. */
  readonly fromPopup?: boolean
  readonly account?: string
}

/** 사이트를 열 때 고르는 원래 탭이다. */
const isOwnTab = ({ fromPopup, account }: ShownTab): boolean => !fromPopup && account === undefined

/** 같은 서버인지 본다. http로 등록했는데 서버가 https로 넘긴 경우도 같은 서버다. */
export function isServedBy(site: Site, url: URL): boolean {
  const registered = parseWebUrl(site.url)
  if (!registered) return false
  if (registered.origin === url.origin) return true
  return (
    registered.protocol === 'http:' &&
    url.protocol === 'https:' &&
    registered.port === '' &&
    url.port === '' &&
    registered.hostname === url.hostname
  )
}

/**
 * 다른 곳에서 다시 열어도 같은 곳을 가리키는 경로. ';jsessionid=…' 같은 경로 매개변수는 떼고,
 * 서버마다 다르게 읽을 수 있는 경로면 null이다.
 */
export function transferablePath({ pathname }: URL): string | null {
  if (AMBIGUOUS_PATH.test(pathname)) return null
  const path = canonicalScope(pathname)
  return pathname.endsWith('/') && path !== '/' ? `${path}/` : path
}

const carriesSecret = (hash: string): boolean =>
  hash.split(/[#&?]/).some((part) => part.includes('=') && isSecretName(part.split('=')[0]))

function withoutSecrets(search: string): string {
  const pairs = search.slice(1).split('&')
  const kept = pairs.filter((pair) => !isSecretName(pair.split('=')[0]))
  if (kept.length === pairs.length) return search
  return kept.length === 0 ? '' : `?${kept.join('&')}`
}

/**
 * from의 화면 주소를 to의 같은 화면 주소로 바꾼다. 구분 경로와 서버만 바꾸고 나머지는 남긴다.
 * from의 화면이 아니면 null이다.
 */
export function counterpartUrl(url: string, from: Site, to: Site): string | null {
  const current = parseWebUrl(url)
  const target = parseWebUrl(to.url)
  if (!current || !target || !isServedBy(from, current) || !isPathInScope(current, from.scope)) {
    return null
  }
  const path = transferablePath(current)
  if (path === null) return null
  const scope = canonicalScope(from.scope)
  const rest = scope === '/' ? path : path.slice(scope.length)
  const base = to.scope === '/' ? '' : canonicalScope(to.scope)
  const hash = carriesSecret(current.hash) ? '' : current.hash
  // 문자열로 이어 붙인다. URL의 상대 해석에 맡기면 '//'로 시작하는 경로가 다른 서버가 된다.
  return `${target.origin}${base}${rest || (base ? '' : '/')}${withoutSecrets(current.search)}${hash}`
}

/** 지금 화면이 속한 사이트. 개발 탭에서 운영 주소로 간 것처럼 탭의 사이트와 다를 수 있다. */
function shownSite(
  { siteId, url }: ShownTab,
  sites: readonly Site[],
  env: Env,
  project: string
): Site | undefined {
  const matched = matchSite(url, sites, siteId ?? undefined)
  if (matched?.env === env && matched.project === project) return matched
  return sites.find((site) => site.id === siteId)
}

/** site의 화면을 가리키는 값. 세션 값처럼 화면과 상관없는 차이는 뺀다. */
function screenKey(url: string, site: Site): string {
  const parsed = parseWebUrl(url)
  const path = parsed && isServedBy(site, parsed) ? transferablePath(parsed) : null
  return parsed && path !== null ? `${path}${parsed.search}${parsed.hash}` : url
}

/** from의 화면을 to로 옮겨도 되는지 본다. 이름이 같은 짝이 따로 있으면 to는 다른 화면의 것이다. */
function isPaired(from: Site, to: Site, sites: readonly Site[]): boolean {
  return (
    from.name === to.name ||
    !sites.some(
      ({ env, project, name }) => env === to.env && project === to.project && name === from.name
    )
  )
}

/** 보고 있는 화면을 toId의 사이트에서 열 곳. 같은 프로젝트의 반대 환경이 아니면 null이다. */
export function counterpartDestination(
  tab: ShownTab,
  toId: string,
  sites: readonly Site[],
  tabs: readonly ShownTab[]
): CounterpartDestination | null {
  const to = sites.find((site) => site.id === toId)
  if (!to || to.env === 'common' || to.project === null) return null
  const fromEnv = to.env === 'dev' ? 'prod' : 'dev'
  const from = shownSite(tab, sites, fromEnv, to.project)
  if (!from || from.env !== fromEnv || from.project !== to.project) return null
  const url = isPaired(from, to, sites) ? counterpartUrl(tab.url, from, to) : null
  if (url !== null) {
    // 이미 그 화면을 보여 주는 탭은 다시 불러오지 않는다. 적던 내용이 남는다.
    const open = tabs.find((each) => each.siteId === to.id && isOwnTab(each))
    const shown = open !== undefined && screenKey(open.url, to) === screenKey(url, to)
    return shown ? { siteId: to.id } : { siteId: to.id, url }
  }
  // 개발 탭이 운영 화면에 가 있으면 "개발 화면으로 전환"이 그 운영 화면을 보여 주게 된다.
  const strayed =
    to.env === 'dev' &&
    tabs.some((each) => each.siteId === to.id && isOwnTab(each) && each.screenEnv === 'prod')
  return strayed ? { siteId: to.id, url: to.url } : { siteId: to.id }
}

/**
 * 계산한 주소를 그대로 열어도 되는지 본다. 운영의 주소는 여는 것만으로 처리되는 요청이 있을 수 있어
 * 사용자가 확인한 것만 연다. 주소 없이 사이트만 여는 것은 묻지 않는다.
 */
export function isApproved(url: string | undefined, env: Env, expected: string | undefined): boolean {
  if (url === undefined) return true
  if (expected === undefined) return env !== 'prod'
  return url === expected
}
