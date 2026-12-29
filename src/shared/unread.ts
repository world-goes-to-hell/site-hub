import type { TabState } from './ipc-shell'
import type { Site } from './types'
import { matchSite } from './url-match'

export interface SiteUnread {
  /** null이면 임시 탭이다. */
  readonly siteId: string | null
  readonly unread: number
}

/**
 * 문서 제목에 안 읽은 수를 넣는 사이트만 알 수 있다.
 * 채팅은 문구로, 웹메일은 맨 앞의 (N)으로 넣는다.
 */
const UNREAD = [/읽지 않은 메시지 (\d+)개/, /(\d+) unread messages?/i, /^\((\d+)\)\s/]

export function unreadFromTitle(title: string): number {
  const found = UNREAD.map((pattern) => pattern.exec(title)).find((match) => match !== null)
  return found ? Number(found[1]) : 0
}

/** 다른 곳으로 나갔거나 멈춘 탭의 제목은 그 사이트의 소식이 아니다. */
export function tabUnread(
  tabs: readonly Pick<TabState, 'siteId' | 'url' | 'title' | 'loadError' | 'account'>[],
  sites: readonly Site[]
): readonly SiteUnread[] {
  return tabs.flatMap(({ siteId, url, title, loadError, account }) => {
    // 다른 계정의 안 읽은 수는 그 사이트의 수에 섞지 않는다.
    if (siteId === null || loadError !== null || account !== undefined) return []
    if (matchSite(url, sites, siteId)?.id !== siteId) return []
    return [{ siteId, unread: unreadFromTitle(title) }]
  })
}

/** 탭과 빠른 채팅이 같은 사이트를 열고 있을 수 있어 큰 값을 남긴다. */
export function unreadBySite(found: readonly SiteUnread[]): Readonly<Record<string, number>> {
  return found.reduce<Record<string, number>>(
    (total, { siteId, unread }) =>
      siteId === null || unread <= (total[siteId] ?? 0) ? total : { ...total, [siteId]: unread },
    {}
  )
}
