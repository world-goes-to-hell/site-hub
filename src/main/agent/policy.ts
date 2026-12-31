import type { Site } from '../../shared/types'
import { defaultScope, ownersOf, parseWebUrl } from '../../shared/url-match'

/** AI가 화면에 할 수 있는 일. 'read'는 읽기와 캡처만 된다. */
export type Access = 'control' | 'read' | 'none'

const ORDER: readonly Access[] = ['none', 'read', 'control']

export function stricter(a: Access, b: Access): Access {
  return ORDER.indexOf(a) < ORDER.indexOf(b) ? a : b
}

/** 자기 주소가 없어, 만든 화면의 주소로 판정하는 화면. */
const isBorrowed = (url: string): boolean => /^(?:about:(?:blank|srcdoc)\b|blob:)/i.test(url)

const originOf = (url: string): string => URL.parse(url)?.origin ?? 'null'
/** 운영과 같은 서버인지 본다. http와 https는 같은 서버로 본다. */
const isProdServer = (url: string, sites: readonly Site[]): boolean => {
  const host = URL.parse(url.replace(/^blob:/i, ''))?.host
  return sites.some((site) => site.env === 'prod' && URL.parse(site.url)?.host === host)
}

/** 사용자가 띠에서 허용한 주소를 개발 사이트처럼 본다. */
const asSites = (allowed: readonly string[]): readonly Site[] =>
  allowed.map((key, order) => ({
    id: key,
    name: key,
    url: key,
    scope: new URL(key).pathname,
    project: null,
    env: 'dev',
    favorite: false,
    color: 'gray',
    autoOpen: false,
    notify: false,
    order
  }))

/**
 * 적힌 대로 읽어도, 서버식으로 읽어도 개발일 때만 조작을 허용한다. 어느 한쪽이라도 운영이면 운영이다.
 * 등록하지 않은 주소는 allowed에 있을 때만 개발로 보고, 운영과 같은 서버이면 읽기만 허용한다.
 */
export function accessOf(
  url: string,
  creatorUrl: string | null,
  sites: readonly Site[],
  allowed: readonly string[]
): Access {
  if (isBorrowed(url)) {
    if (!creatorUrl || isBorrowed(creatorUrl)) return 'none'
    const creator = accessOf(creatorUrl, null, sites, allowed)
    if (!/^blob:/i.test(url)) return creator
    // 담긴 화면이 스스로 연 blob일 수 있다. 만든 서버가 다르면 바깥 화면의 규칙을 쓸 수 없다.
    if (originOf(url) !== originOf(creatorUrl)) return 'none'
    return isProdServer(url, sites) ? stricter(creator, 'read') : creator
  }
  const owners = ownersOf(url, sites)
  if (owners.some((owner) => owner?.env === 'prod')) return 'read'
  if (owners.length === 0 || owners.some((owner) => owner?.env === 'common')) return 'none'
  const permitted = ownersOf(url, asSites(allowed))
  if (!owners.every((owner, index) => (owner ?? permitted[index]) !== null)) return 'none'
  return owners.includes(null) && isProdServer(url, sites) ? 'read' : 'control'
}

/** 사용자가 허용할 단위. origin과 첫 경로다. 첫 경로를 알 수 없으면 origin 전체다. */
export function allowKey(url: string): string | null {
  const parsed = parseWebUrl(url)
  return parsed ? `${parsed.origin}${defaultScope(url)}` : null
}
