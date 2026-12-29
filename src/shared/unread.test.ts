import { describe, expect, it } from 'vitest'
import { testSite } from './test-site'
import { tabUnread, unreadBySite, unreadFromTitle } from './unread'

describe('unreadFromTitle', () => {
  it.each([
    ['읽지 않은 메시지 3개 - Team.Chat', 3],
    ['general - 읽지 않은 메시지 12개 - Team.Chat', 12],
    ['1 unread message - Team.Chat', 1],
    ['4 unread messages - general - Team.Chat', 4],
    ['(5) (주)예시회사 웹메일 :: 받은편지함', 5],
    ['(120) 받은편지함', 120],
    ['general - Team.Chat', 0],
    ['회의록 (2023) 정리', 0],
    ['받은편지함 (3)', 0],
    ['', 0]
  ])('%s', (title, count) => {
    expect(unreadFromTitle(title)).toBe(count)
  })
})

describe('unreadBySite', () => {
  it('사이트마다 큰 값을 남기고 0과 임시 탭은 뺀다', () => {
    expect(
      unreadBySite([
        { siteId: 'mail', unread: 2 },
        { siteId: 'chat', unread: 1 },
        { siteId: 'chat', unread: 3 },
        { siteId: 'other', unread: 0 },
        { siteId: null, unread: 9 }
      ])
    ).toEqual({ mail: 2, chat: 3 })
  })
})

describe('tabUnread', () => {
  const sites = [testSite('a', 'https://mail.example.com/')]
  const tab = { siteId: 'a', url: 'https://mail.example.com/?_task=mail', title: '(2) 받은편지함' }

  it('그 사이트를 보고 있는 탭의 수만 센다', () => {
    const tabs = [
      { ...tab, loadError: null },
      { ...tab, url: 'https://news.example.net/', loadError: null },
      { ...tab, loadError: '화면이 멈췄습니다.' },
      { ...tab, siteId: null, loadError: null }
    ]
    expect(tabUnread(tabs, sites)).toEqual([{ siteId: 'a', unread: 2 }])
  })
})

it('다른 계정으로 연 탭의 안 읽은 수는 세지 않는다', () => {
  const site = testSite('a', 'https://ex.co.kr/')
  const tab = { siteId: 'a', url: site.url, title: '(3) 메일', loadError: null }
  expect(tabUnread([{ ...tab, account: '김' }], [site])).toEqual([])
})
