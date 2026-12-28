import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { NotificationEntry, TabState } from '../shared/ipc-shell'
import { testSite } from '../shared/test-site'
import { createNotificationLog, knownUnread, type NotificationLog } from './notification-log'

const publish = vi.fn<(list: readonly NotificationEntry[]) => void>()
let clock = 0
let log: NotificationLog

beforeEach(() => {
  vi.resetAllMocks()
  clock = 1000
  log = createNotificationLog({ publish, now: () => clock })
})

const shown = (): readonly (readonly [string, number, number])[] =>
  log.list().map(({ siteId, count, time }) => [siteId, count, time])

const sitesShown = (): readonly string[] => log.list().map(({ siteId }) => siteId)

/** 시간을 보낸 뒤, 지금 알 수 있는 사이트의 안 읽은 수를 알린다. 없는 사이트는 모르는 것이다. */
const after = (ms: number, known: Record<string, number>): void => {
  clock += ms
  log.record(new Map(Object.entries(known)))
}

describe('알림 모아 보기', () => {
  test('안 읽은 수가 늘어난 사이트와 시각을 최근 것부터 모은다', () => {
    after(0, { mail: 2 })
    after(10, { mail: 2, chat: 1 })
    expect(shown()).toEqual([
      ['chat', 1, 1010],
      ['mail', 2, 1000]
    ])
    expect(publish).toHaveBeenCalledTimes(2)
  })

  test('같거나 줄어든 수는 적지 않는다', () => {
    after(0, { mail: 3 })
    after(10, { mail: 3 })
    after(10, { mail: 1 })
    after(10, { mail: 0 })
    expect(shown()).toEqual([['mail', 3, 1000]])
    expect(publish).toHaveBeenCalledTimes(1)
  })

  test('같은 사이트가 이어서 늘면 맨 위 항목을 새 것으로 바꾼다', () => {
    after(0, { mail: 1 })
    after(10, { mail: 2 })
    expect(shown()).toEqual([['mail', 2, 1010]])
  })

  test('읽은 직후에 온 같은 수의 소식도 적는다', () => {
    after(0, { chat: 1 })
    after(10, { chat: 1, mail: 1 })
    after(10, { chat: 0, mail: 1 })
    after(5000, { chat: 1, mail: 1 })
    expect(sitesShown()).toEqual(['chat', 'mail', 'chat'])
  })

  test('새로고침한 화면이 잠깐 0이었다가 같은 수가 되면 다시 적지 않는다', () => {
    after(0, { mail: 2 })
    after(10, { chat: 1, mail: 2 })
    after(10, { chat: 1 })
    after(500, { chat: 1, mail: 0 })
    after(2000, { chat: 1, mail: 2 })
    expect(sitesShown()).toEqual(['chat', 'mail'])
  })

  test('오래 알 수 없다가 같거나 적은 수로 돌아오면 다시 적지 않는다', () => {
    after(0, { mail: 3 })
    after(10, { chat: 1, mail: 3 })
    after(10, { chat: 1 })
    after(600_000, { chat: 1, mail: 3 })
    after(10, { chat: 1 })
    after(600_000, { chat: 1, mail: 2 })
    expect(sitesShown()).toEqual(['chat', 'mail'])
  })

  test('알 수 없는 사이에 늘었으면 적는다', () => {
    after(0, { mail: 2 })
    after(10, {})
    after(60_000, { mail: 5 })
    expect(shown()).toEqual([['mail', 5, 61_010]])
  })

  test('새로 연 화면이 계속 0이면 읽은 것이므로, 다음 소식은 적는다', () => {
    after(0, { mail: 2 })
    after(10, { chat: 1, mail: 2 })
    after(10, { chat: 1 })
    after(500, { chat: 1, mail: 0 })
    after(60_000, { chat: 1, mail: 1 })
    expect(sitesShown()).toEqual(['mail', 'chat', 'mail'])
  })

  test('새로 연 화면이 수를 넣기 전에 닫혔다가 다시 열려도 다시 적지 않는다', () => {
    after(0, { mail: 2 })
    after(10, { chat: 1, mail: 2 })
    after(10, { chat: 1 })
    after(500, { chat: 1, mail: 0 })
    after(2000, { chat: 1 })
    after(600_000, { chat: 1, mail: 2 })
    expect(sitesShown()).toEqual(['chat', 'mail'])
  })

  test('50개까지만 둔다', () => {
    for (let index = 0; index < 60; index += 1) after(10, { [`s${index}`]: 1 })
    expect(log.list()).toHaveLength(50)
    expect(log.list()[0].siteId).toBe('s59')
  })

  test('지우면 비우고, 남아 있는 수는 다시 적지 않는다', () => {
    after(0, { mail: 2 })
    log.clear()
    after(10, { mail: 2 })
    expect(log.list()).toEqual([])
    expect(publish).toHaveBeenLastCalledWith([])
  })
})

describe('알 수 있는 안 읽은 수', () => {
  const site = testSite('a', 'https://a.example.com/')
  const tab = (title: string, extra: Partial<TabState> = {}) => ({
    siteId: 'a',
    url: site.url,
    title,
    loading: false,
    loadError: null,
    ...extra
  })

  test('다 불러온 탭의 0은 알 수 있는 값이다', () => {
    expect(knownUnread([tab('받은편지함')], [site], null)).toEqual(new Map([['a', 0]]))
  })

  test('불러오는 중의 0과 열지 못한 탭은 모르는 값이다', () => {
    const tabs = [tab('받은편지함', { loading: true }), tab('(2) x', { loadError: '실패' })]
    expect(knownUnread(tabs, [site], null)).toEqual(new Map())
    expect(knownUnread([tab('(2) x', { loading: true })], [site], null)).toEqual(
      new Map([['a', 2]])
    )
  })

  test('탭과 빠른 채팅 가운데 큰 값을 쓴다', () => {
    const found = knownUnread([tab('(1) x')], [site], { siteId: 'a', unread: 4 })
    expect(found).toEqual(new Map([['a', 4]]))
  })
})
