import type { Screen } from '../../shared/screens'
import { resolveAddressInput } from '../../shared/site-rules'
import type { Site } from '../../shared/types'
import { siteLabel } from './home-model'

export type PaletteItem =
  | { readonly kind: 'site'; readonly site: Site }
  | { readonly kind: 'screen'; readonly screen: Screen; readonly site: Site }
  | { readonly kind: 'address'; readonly text: string; readonly url: string }
  /** 웹에서 찾는다. */
  | { readonly kind: 'web'; readonly text: string }

const EXPLICIT_WEB = /^https?:/i

/** 이름이 맞으면 0, 프로젝트나 주소만 맞으면 1, 맞지 않으면 null. */
function rank(site: Site, needle: string): number | null {
  const has = (value: string): boolean => value.toLowerCase().includes(needle)
  // 화면에는 '프로젝트 이름'으로 보이므로 그대로 입력해도 찾는다.
  if (has(site.name) || has(siteLabel(site))) return 0
  return has(site.project ?? '') || has(site.url) ? 1 : null
}

/** 이름·프로젝트·주소의 일부로 찾는다. 빈 검색어면 즐겨찾기를 먼저 보여 준다. */
export function searchSites(query: string, sites: readonly Site[]): Site[] {
  const needle = query.trim().toLowerCase()
  const score = (site: Site): number | null =>
    needle ? rank(site, needle) : Number(!site.favorite)
  return sites
    .flatMap((site) => {
      const value = score(site)
      return value === null ? [] : [{ site, value }]
    })
    .sort((x, y) => x.value - y.value || x.site.order - y.site.order)
    .map(({ site }) => site)
}

/** 저장한 화면을 이름과 사이트 이름의 일부로 찾는다. 사이트가 없어진 것은 뺀다. */
function searchScreens(
  query: string,
  sites: readonly Site[],
  screens: readonly Screen[]
): PaletteItem[] {
  const needle = query.trim().toLowerCase()
  return screens.flatMap((screen): PaletteItem[] => {
    const site = sites.find(({ id }) => id === screen.siteId)
    const found = site && `${screen.name} ${siteLabel(site)}`.toLowerCase().includes(needle)
    return site && found ? [{ kind: 'screen', screen, site }] : []
  })
}

/**
 * 검색 창에 보여 줄 항목. 저장한 화면은 사이트 뒤에 둔다. 입력이 주소면 그 주소 열기를 함께 보여 준다.
 * http(s)로 시작하면 맨 앞에, 아니면 등록한 사이트 뒤에 둔다. 주소가 아니면 끝에 웹 검색을 둔다.
 */
export function paletteItems(
  query: string,
  sites: readonly Site[],
  screens: readonly Screen[] = []
): PaletteItem[] {
  const found = [
    ...searchSites(query, sites).map((site): PaletteItem => ({ kind: 'site', site })),
    ...searchScreens(query, sites, screens)
  ]
  const text = query.trim()
  const target = resolveAddressInput(text, sites)
  if (target.kind === 'search') return [...found, { kind: 'web', text }]
  if (target.kind !== 'site' && target.kind !== 'temp') return found
  const address: PaletteItem = { kind: 'address', text, url: target.url }
  return EXPLICIT_WEB.test(text) ? [address, ...found] : [...found, address]
}
