import type { Env, Site } from './types'

/** 나란히 놓은 두 탭의 id. 둘 중 하나를 볼 때 함께 보인다. */
export interface SplitPair {
  readonly left: string
  readonly right: string
}

export type SplitTarget =
  | { readonly kind: 'site'; readonly id: string }
  | { readonly kind: 'tab'; readonly id: string }

interface SplitTab {
  readonly id: string
  readonly siteId: string | null
  /** 다른 계정으로 연 탭. 상대 환경 사이트의 것이어도 따로 고른다. */
  readonly account?: string
}

export const pairHas = (pair: SplitPair | null, tabId: string | null): pair is SplitPair =>
  pair !== null && (pair.left === tabId || pair.right === tabId)

export const otherOf = ({ left, right }: SplitPair, tabId: string): string =>
  tabId === left ? right : left

/** 홈과 같이 개발은 왼쪽, 운영은 오른쪽에 둔다. 그 밖에는 보던 탭이 왼쪽이다. */
export function pairOf(
  current: { readonly id: string; readonly env: Env },
  other: { readonly id: string; readonly env: Env }
): SplitPair {
  const isSwapped = current.env === 'prod' && other.env === 'dev'
  return isSwapped ? { left: other.id, right: current.id } : { left: current.id, right: other.id }
}

/** 같은 프로젝트의 반대쪽 환경. 이름이 같은 사이트가 먼저 나온다. */
function counterparts(siteId: string | null, sites: readonly Site[]): readonly Site[] {
  const self = sites.find(({ id }) => id === siteId)
  if (!self || self.project === null || self.env === 'common') return []
  const opposite = self.env === 'dev' ? 'prod' : 'dev'
  const isNamesake = ({ name }: Site): number => (name === self.name ? 0 : 1)
  return sites
    .filter(({ env, project }) => env === opposite && project === self.project)
    .toSorted((a, b) => isNamesake(a) - isNamesake(b) || a.order - b.order)
}

/** 보고 있는 탭 옆에 놓을 수 있는 것. 반대쪽 환경, 열어 둔 다른 탭의 순서다. */
export function splitTargets(
  current: SplitTab,
  tabs: readonly SplitTab[],
  sites: readonly Site[]
): readonly SplitTarget[] {
  const opposite = counterparts(current.siteId, sites).map(({ id }) => id)
  const others = tabs.filter(
    ({ id, siteId, account }) =>
      id !== current.id &&
      (siteId === null || account !== undefined || !opposite.includes(siteId))
  )
  return [
    ...opposite.map((id) => ({ kind: 'site', id }) as const),
    ...others.map(({ id }) => ({ kind: 'tab', id }) as const)
  ]
}
