import type { Result, Site } from '../../shared/types'
import { ownersOf, parseWebUrl } from '../../shared/url-match'
import { accessOf } from './policy'

interface Picked {
  readonly site: Site
  readonly address: string
}

const refuse = (reason: string): { ok: false; reason: string } => ({ ok: false, reason })

/** 개발은 같은 사이트 안의 경로까지, 운영은 등록한 주소만 연다. */
function addressFor(site: Site, path: string | undefined, sites: readonly Site[]): Result<string> {
  if (path === undefined) return { ok: true, value: site.url }
  if (site.env !== 'dev') return refuse('운영 사이트는 등록한 첫 주소만 열 수 있습니다. path를 빼세요.')
  const url = parseWebUrl(URL.parse(path, site.url)?.href ?? '')
  const isOwn = url !== null && url.origin === parseWebUrl(site.url)?.origin
  return isOwn && accessOf(url.href, null, sites, []) === 'control'
    ? { ok: true, value: url.href }
    : refuse('개발 사이트로 등록한 경로가 아니어서 열지 않았습니다.')
}

/** 등록한 첫 주소이거나, 개발 사이트에 속한 주소다. */
function pickUrl(href: string, openable: readonly Site[], sites: readonly Site[]): Result<Picked> {
  const exact = openable.filter(({ url }) => parseWebUrl(url)?.href === href)
  if (exact.length === 1) return { ok: true, value: { site: exact[0], address: exact[0].url } }
  const owner = ownersOf(href, sites)[0]
  const site = openable.find(({ id, env }) => id === owner?.id && env === 'dev')
  return site && accessOf(href, null, sites, []) === 'control'
    ? { ok: true, value: { site, address: href } }
    : refuse('열 수 없는 주소입니다. 등록한 주소나 개발 사이트 안의 주소만 엽니다.')
}

/** wanted는 id, 등록한 이름, 주소 중 하나다. 하나로 정할 수 없으면 고르지 않는다. */
export function pickSite(
  wanted: string,
  path: string | undefined,
  sites: readonly Site[]
): Result<Picked> {
  const openable = sites.filter(({ env }) => env !== 'common')
  const web = parseWebUrl(wanted)
  if (web) {
    const target = parseWebUrl(path === undefined ? web.href : (URL.parse(path, web.href)?.href ?? ''))
    return pickUrl(target?.href ?? '', openable, sites)
  }
  const byId = openable.filter(({ id }) => id === wanted)
  const found = byId.length > 0 ? byId : openable.filter(({ name }) => name === wanted.trim())
  if (found.length > 1) return refuse('이름이 같은 사이트가 여럿입니다. id로 고르세요.')
  if (found.length === 0) return refuse('열 수 없는 사이트입니다. 아래에서 고르세요.')
  const address = addressFor(found[0], path, sites)
  return address.ok ? { ok: true, value: { site: found[0], address: address.value } } : address
}
