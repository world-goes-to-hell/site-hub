import type { NotificationEntry, TabState } from '../shared/ipc-shell'
import type { Site } from '../shared/types'
import { tabUnread, unreadFromTitle, type SiteUnread } from '../shared/unread'

/**
 * 새로 불러온 화면은 제목에 안 읽은 수를 늦게 넣을 수 있다. 그동안의 0은 읽은 것으로 치지 않는다.
 */
const SETTLE_MS = 15_000
const LIMIT = 50

export interface NotificationLogDeps {
  publish(list: readonly NotificationEntry[]): void
  now(): number
}

export interface NotificationLog {
  /** 지금 알 수 있는 사이트의 안 읽은 수(0 포함)를 받는다. 없는 사이트는 모르는 것이다. */
  record(known: ReadonlyMap<string, number>): void
  /** 최근 것부터다. */
  list(): readonly NotificationEntry[]
  clear(): void
}

type ScreenTab = Pick<TabState, 'siteId' | 'url' | 'title' | 'loading' | 'loadError'>

/**
 * 탭과 빠른 채팅에서 지금 믿을 수 있는 수를 모은다. 불러오는 중의 0, 열지 못한 탭,
 * 닫은 탭은 읽은 것이 아니라 알 수 없는 것이므로 넣지 않는다.
 */
export function knownUnread(
  tabs: readonly ScreenTab[],
  sites: readonly Site[],
  chat: SiteUnread | null
): ReadonlyMap<string, number> {
  const settled = tabs.filter(({ loading, title }) => !loading || unreadFromTitle(title) > 0)
  const found = [...tabUnread(settled, sites), ...(chat ? [chat] : [])]
  return found.reduce((known, { siteId, unread }) => {
    if (siteId !== null) known.set(siteId, Math.max(unread, known.get(siteId) ?? 0))
    return known
  }, new Map<string, number>())
}

interface Seen {
  /** 다음 수가 이것보다 커야 새 소식이다. */
  readonly count: number
  /** 그 뒤로 알 수 없었던 적이 있다. */
  readonly away: boolean
  /** 알 수 없다가 0으로 돌아온 시각. */
  readonly zeroSince: number | null
}

const NEVER: Seen = { count: 0, away: false, zeroSince: null }

/** 알게 된 수를 반영한다. */
function seeing(before: Seen, count: number, time: number): Seen {
  if (count > 0) return { count, away: false, zeroSince: null }
  if (before.away) return { count: before.count, away: false, zeroSince: time }
  // 살아 있는 화면에서 0이 되면 읽은 것이다. 새로 연 화면은 조금 기다린 뒤에 그렇게 본다.
  const waiting = before.zeroSince !== null && time - before.zeroSince < SETTLE_MS
  return waiting ? before : NEVER
}

/** 새로 연 화면이 0인 채로 충분히 있었다. */
const stayedZero = ({ zeroSince }: Seen, time: number): boolean =>
  zeroSince !== null && time - zeroSince >= SETTLE_MS

const isNews = (before: Seen, count: number, time: number): boolean =>
  count > (stayedZero(before, time) ? 0 : before.count)

/** 알 수 없게 된다. 그 뒤에 흐른 시간은 0이 이어진 시간으로 치지 않는다. */
const leaving = (before: Seen, time: number): Seen =>
  stayedZero(before, time) ? { ...NEVER, away: true } : { ...before, away: true, zeroSince: null }

/** 사이트의 화면은 건드리지 않고 안 읽은 수만 본다. 메모리에만 두고 디스크에 쓰지 않는다. */
export function createNotificationLog({ publish, now }: NotificationLogDeps): NotificationLog {
  let entries: readonly NotificationEntry[] = []
  let seen: ReadonlyMap<string, Seen> = new Map()
  let nextId = 0

  const replace = (next: readonly NotificationEntry[]): void => {
    entries = next
    publish(entries)
  }
  const add = (siteId: string, count: number, time: number): void => {
    nextId += 1
    // 맨 위가 같은 사이트면 줄을 늘리지 않는다.
    const rest = entries[0]?.siteId === siteId ? entries.slice(1) : entries
    replace([{ id: `n${nextId}`, siteId, count, time }, ...rest].slice(0, LIMIT))
  }

  return {
    record(known) {
      const time = now()
      const next = new Map(seen)
      for (const [siteId, before] of seen) {
        if (!known.has(siteId) && !before.away) next.set(siteId, leaving(before, time))
      }
      const news = [...known].filter(([siteId, count]) =>
        isNews(seen.get(siteId) ?? NEVER, count, time)
      )
      for (const [siteId, count] of known) {
        next.set(siteId, seeing(seen.get(siteId) ?? NEVER, count, time))
      }
      seen = next
      for (const [siteId, count] of news) add(siteId, count, time)
    },
    list: () => entries,
    clear: () => replace([])
  }
}
