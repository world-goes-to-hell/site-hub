import type { Site } from './types'

/**
 * 공통 업무(프로젝트에 속하지 않은) 사이트는 탭 줄에 나오지 않고 왼쪽 목록에서만 연다.
 * 화면은 탭처럼 그대로 살아 있다.
 */

/** 탭 줄의 높이. styles.css의 .tab-bar와 맞춘다. */
export const TAB_BAR_HEIGHT = 46
/** 탭 줄의 오른쪽 끝에 Windows가 창 버튼을 그리는 너비. */
export const WINDOW_BUTTONS_WIDTH = 140

interface TabRef {
  readonly id: string
  readonly siteId: string | null
  /** 새 창에서 옮겨 온 탭. 그 사이트의 원래 탭이 아니므로 언제나 탭 줄에 보인다. */
  readonly fromPopup?: boolean
  /** 다른 계정으로 연 탭의 계정 이름. 원래 탭이 아니므로 언제나 탭 줄에 보인다. */
  readonly account?: string
  /** 새 창으로 떼어 낸 탭. 탭 줄에 보이지 않는다. */
  readonly detached?: boolean
}

function isCommonTab({ siteId, fromPopup, account }: TabRef, sites: readonly Site[]): boolean {
  if (fromPopup || account !== undefined) return false
  return sites.some((site) => site.id === siteId && site.project === null)
}

export function barTabs<T extends TabRef>(tabs: readonly T[], sites: readonly Site[]): readonly T[] {
  return tabs.filter((tab) => !tab.detached && !isCommonTab(tab, sites))
}

/** 열려 있는 공통 업무 사이트의 id와 그 탭 id. */
export function commonTabs(
  tabs: readonly TabRef[],
  sites: readonly Site[]
): ReadonlyMap<string, string> {
  return new Map(
    tabs.flatMap((tab) =>
      tab.siteId !== null && isCommonTab(tab, sites) ? [[tab.siteId, tab.id] as const] : []
    )
  )
}

/** 탭 줄에서 옆 탭과 자리를 바꾼 목록. 옮길 곳이 없으면 받은 목록을 그대로 돌려준다. */
export function moveInBar<T extends TabRef>(
  tabs: readonly T[],
  sites: readonly Site[],
  id: string,
  step: -1 | 1
): readonly T[] {
  const bar = barTabs(tabs, sites)
  const at = bar.findIndex((tab) => tab.id === id)
  const other = at < 0 ? undefined : bar[at + step]
  if (!other) return tabs
  const moved = bar[at]
  return tabs.map((tab) => (tab === moved ? other : tab === other ? moved : tab))
}

/** 탭을 before의 앞에, before가 null이면 맨 끝에 놓은 목록. 바뀌지 않으면 받은 목록을 그대로 돌려준다. */
export function placeBefore<T extends TabRef>(
  tabs: readonly T[],
  id: string,
  before: string | null
): readonly T[] {
  const moved = tabs.find((tab) => tab.id === id)
  if (!moved || before === id) return tabs
  const others = tabs.filter((tab) => tab !== moved)
  const at = before === null ? others.length : others.findIndex((tab) => tab.id === before)
  if (at < 0) return tabs
  const placed = others.toSpliced(at, 0, moved)
  return placed.every((tab, index) => tab === tabs[index]) ? tabs : placed
}

/** 보고 있던 탭을 닫은 뒤에 보여 줄 탭. null이면 홈이다. */
export function activeAfterClose(
  tabs: readonly TabRef[],
  sites: readonly Site[],
  closedId: string
): string | null {
  const index = tabs.findIndex((tab) => tab.id === closedId)
  if (index < 0 || isCommonTab(tabs[index], sites)) return null
  const right = barTabs(tabs.slice(index + 1), sites)[0]
  const left = barTabs(tabs.slice(0, index), sites).at(-1)
  return (right ?? left)?.id ?? null
}
