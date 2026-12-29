import { isServedBy, transferablePath } from './counterpart'
import type { Site } from './types'
import { matchSite, parseWebUrl } from './url-match'

/** 저장한 화면 바로 가기. */
export interface Screen {
  readonly id: string
  readonly siteId: string
  readonly name: string
  /** 서버 주소를 뺀 경로, 검색 값, # 뒤. 서버 주소가 바뀌어도 따라간다. */
  readonly path: string
}

export interface ScreenInput {
  /** 있으면 그 바로 가기를 고친다. */
  readonly id?: string
  readonly siteId: string
  readonly name: string
  readonly path: string
}

export const SCREEN_LIMITS = { count: 200, name: 80, path: 2000 } as const

/** 화면에서 보내는 저장 요청. 경로는 main이 주소에서 계산한다. */
export interface ScreenSaveRequest {
  readonly siteId: string
  readonly url: string
  readonly name: string
}

export interface ScreenTarget {
  readonly site: Site
  readonly path: string
  readonly saved?: Screen
}

/** site의 화면이면 저장할 경로, 아니면 null이다. */
export function screenPathOf(url: string, site: Site): string | null {
  const current = parseWebUrl(url)
  if (!current || !isServedBy(site, current)) return null
  const pathname = transferablePath(current)
  if (pathname === null) return null
  const path = `${pathname}${current.search}${current.hash}`
  return path.length <= SCREEN_LIMITS.path ? path : null
}

/** 저장한 화면의 지금 주소. */
export function screenUrl(site: Site, path: string): string | null {
  const registered = parseWebUrl(site.url)
  // 문자열로 이어 붙인다. URL의 상대 해석에 맡기면 '//'로 시작하는 경로가 다른 서버가 된다.
  return registered && path.startsWith('/') ? `${registered.origin}${path}` : null
}

/** site에서 지금 보는 화면으로 저장한 바로 가기. */
export function findScreen(
  screens: readonly Screen[],
  site: Site,
  url: string
): Screen | undefined {
  const path = screenPathOf(url, site)
  return screens.find((screen) => screen.siteId === site.id && screen.path === path)
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

/** 파일이나 화면에서 온 값을 확인한다. */
export function parseScreen(raw: unknown): Screen | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { id, siteId, name, path } = raw as Partial<Record<keyof Screen, unknown>>
  if (!isText(id) || !isText(siteId) || !isText(name) || !isText(path)) return null
  if (!path.startsWith('/') || path.length > SCREEN_LIMITS.path) return null
  return { id, siteId, name: name.trim().slice(0, SCREEN_LIMITS.name), path }
}

/** 탭에서 지금 보는 화면을 바로 가기로 저장할 수 있으면 그 사이트와 경로다. */
export function screenTarget(
  tab: { readonly siteId: string | null; readonly url: string },
  sites: readonly Site[],
  screens: readonly Screen[]
): ScreenTarget | null {
  if (tab.siteId === null) return null
  const site =
    matchSite(tab.url, sites, tab.siteId) ?? sites.find((each) => each.id === tab.siteId)
  const path = site ? screenPathOf(tab.url, site) : null
  if (!site || path === null) return null
  const saved = screens.find((screen) => screen.siteId === site.id && screen.path === path)
  return saved ? { site, path, saved } : { site, path }
}
