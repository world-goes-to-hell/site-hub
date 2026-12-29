import type { ShortcutName } from '../../shared/ipc-shell'

/** 탭 줄의 새 탭. 탭 id는 UUID라 겹치지 않는다. */
export const NEW_TAB_STOP = 'new'

export interface TabBarState {
  /** 탭 줄에 보이는 탭의 id. */
  readonly bar: readonly string[]
  /** 탭 줄에 새 탭이 있다. */
  readonly newTab: boolean
  /** 지금 보는 곳. null은 홈이다. */
  readonly current: string | null
}

/** 단축키로 옮겨 갈 곳. null은 홈이고, undefined면 옮기지 않는다. */
export function stopFor(
  name: ShortcutName,
  { bar, newTab, current }: TabBarState
): string | null | undefined {
  const stops = [null, ...bar, ...(newTab ? [NEW_TAB_STOP] : [])]
  const at = stops.indexOf(current)
  if (name === 'next-tab') return stops[(at + 1) % stops.length]
  // 탭 줄에 없는 공통 업무 화면에서 뒤로 돌면 마지막 탭이다.
  if (name === 'previous-tab') return stops.at(at <= 0 ? -1 : at - 1)
  if (name === 'last-tab') return stops.at(-1)
  const number = /^tab-([1-8])$/.exec(name)?.[1]
  return number === undefined ? undefined : stops[Number(number) - 1]
}
