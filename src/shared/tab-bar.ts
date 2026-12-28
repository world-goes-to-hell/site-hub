import type { Site } from './types'

/**
 * 공통 업무(프로젝트에 속하지 않은) 사이트는 탭 줄에 나오지 않고 왼쪽 목록에서만 연다.
 * 화면은 탭처럼 그대로 살아 있다.
 */

interface TabRef {
  readonly id: string
  readonly siteId: string | null
}

function isCommonTab({ siteId }: TabRef, sites: readonly Site[]): boolean {
  return sites.some((site) => site.id === siteId && site.project === null)
}

export function barTabs<T extends TabRef>(tabs: readonly T[], sites: readonly Site[]): readonly T[] {
  return tabs.filter((tab) => !isCommonTab(tab, sites))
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
