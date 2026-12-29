import { parseWebUrl } from './url-match'

/** 다시 열 수 있게 적어 두는 탭. */
export interface SavedTab {
  /** null이면 등록하지 않은 주소를 연 임시 탭이다. */
  readonly siteId: string | null
  readonly url: string
}

export interface TabSession {
  readonly tabs: readonly SavedTab[]
  /** 보고 있던 탭의 순서. 홈이면 null이다. */
  readonly active: number | null
}

export const EMPTY_SESSION: TabSession = { tabs: [], active: null }
/** 손상된 파일이 화면을 끝없이 열지 못하게 한다. */
const MAX_TABS = 50

interface OpenTab extends SavedTab {
  readonly id: string
  readonly fromPopup?: boolean
  readonly account?: string
}

function toSavedTab(raw: unknown): SavedTab | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { siteId, url } = raw as Partial<Record<keyof SavedTab, unknown>>
  if (siteId !== null && typeof siteId !== 'string') return null
  return typeof url === 'string' && parseWebUrl(url) ? { siteId, url } : null
}

/** 다시 열 수 없는 화면(blob 등)을 빼고, 보고 있던 탭의 순서를 맞춘다. */
function pick(items: readonly (SavedTab | null)[], active: number): TabSession {
  const kept = items
    .map((tab, index) => ({ tab, index }))
    .filter((item): item is { tab: SavedTab; index: number } => item.tab !== null)
    .slice(0, MAX_TABS)
  const at = kept.findIndex(({ index }) => index === active)
  return { tabs: kept.map(({ tab }) => tab), active: at < 0 ? null : at }
}

/** 사이트마다 원래 탭 하나만 되살린다. 새 창에서 옮겨 온 것과 다른 계정으로 연 것은 뺀다. */
function isExtra({ siteId, fromPopup, account }: OpenTab): boolean {
  // 다른 계정의 로그인은 디스크에 남기지 않으므로 되살려도 그 계정이 아니다.
  if (account !== undefined) return true
  return Boolean(fromPopup) && siteId !== null
}

export function sessionOf(tabs: readonly OpenTab[], activeTabId: string | null): TabSession {
  return pick(
    tabs.map((tab) => (isExtra(tab) ? null : toSavedTab(tab))),
    tabs.findIndex(({ id }) => id === activeTabId)
  )
}

/** 파일에서 읽은 값을 확인한다. */
export function parseSession(raw: unknown): TabSession | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { tabs, active } = raw as Partial<Record<keyof TabSession, unknown>>
  if (!Array.isArray(tabs)) return null
  return pick(tabs.map(toSavedTab), typeof active === 'number' ? active : -1)
}
