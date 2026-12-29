import { describe, expect, test } from 'vitest'
import { testSite } from '../../shared/test-site'
import {
  createRateLimit,
  decidePanelOpen,
  decideWindowOpen,
  isMailLink,
  isNavigationAllowed,
  keepInSpace,
  type WindowOpenRequest,
  opensAsTab
} from './navigation-policy'

const HOME = 'https://app.example.com/main/home'
const A = testSite('a', 'https://app.example.com/main')
const B = testSite('b', 'https://app.example.com/old')
const C = testSite('c', 'https://gw.example.co.kr/')
const SITES = [A, B, C]

const request = (url: string, overrides: Partial<WindowOpenRequest> = {}): WindowOpenRequest => ({
  url,
  frameName: '',
  disposition: 'foreground-tab',
  hasPostBody: false,
  ...overrides
})
const decide = (
  url: string,
  overrides: Partial<WindowOpenRequest> = {},
  siteId: string | null = 'a',
  current = HOME
): unknown => decideWindowOpen(request(url, overrides), siteId, current, SITES)

describe('decideWindowOpen', () => {
  test.each<[string, string, Partial<WindowOpenRequest>]>([
    ['about:blank', 'about:blank', {}],
    ['이름을 붙인 about:blank', 'about:blank', { frameName: 'approvalPop' }],
    ['주소 없이 연 창', '', {}],
    ['POST', 'https://other.example.net/pay', { hasPostBody: true }],
    ['이름을 붙인 창', 'https://other.example.net/auth', { frameName: 'authPop' }],
    ['크기를 정한 창', 'https://other.example.net/auth', { disposition: 'new-window' }],
    ['다른 등록 사이트라도 이름을 붙인 창', B.url, { frameName: 'pop' }]
  ])('1. %s은 로그인을 함께 쓰는 화면', (_name, url, overrides) => {
    expect(decide(url, overrides)).toEqual({ kind: 'child' })
  })

  test('2. 현재 사이트가 아닌 등록 사이트는 그 사이트 탭', () => {
    expect(decide('https://app.example.com/old/x')).toEqual({ kind: 'site-tab', siteId: 'b' })
    expect(decide('https://gw.example.co.kr/doc', { frameName: '_blank' })).toEqual({
      kind: 'site-tab',
      siteId: 'c'
    })
    expect(decide(HOME, {}, null, 'https://temp.example.org/')).toEqual({
      kind: 'site-tab',
      siteId: 'a'
    })
  })

  test('같은 주소를 두 번 등록했으면 현재 사이트로 본다', () => {
    const twin = testSite('twin', A.url, { order: -1 })
    const decided = decideWindowOpen(request(HOME), 'a', HOME, [twin, A])
    expect(decided).toEqual({ kind: 'child' })
  })

  test.each([
    ['현재 화면과 같은 origin', 'https://app.example.com/etc/help'],
    ['현재 사이트의 주소', 'https://app.example.com/main/print'],
    ['등록한 사이트와 대표 도메인이 같은 주소', 'https://example.co.kr/'],
    ['현재 화면이 만든 blob', 'blob:https://app.example.com/0f0e'],
    ['대표 도메인이 같고 포트가 다른 주소', 'http://dev.example.co.kr:8080/x']
  ])('3. %s은 로그인을 함께 쓰는 화면', (_name, url) => {
    expect(decide(url)).toEqual({ kind: 'child' })
  })

  test('3. 임시 탭에서는 지금 화면과 대표 도메인이 같은 주소도 로그인을 함께 쓰는 화면', () => {
    const temp = 'https://www.example.org/'
    expect(decide('https://mail.example.org/', {}, null, temp)).toEqual({ kind: 'child' })
    expect(decide('https://mail.example.net/', {}, null, temp)).toEqual({ kind: 'tab' })
  })

  test.each(['https://evilexample.co.kr/', 'https://example.co.kr.example.net/'])(
    '4. 그 밖의 웹 주소는 앱의 탭: %s',
    (url) => {
      expect(decide(url)).toEqual({ kind: 'tab' })
    }
  )

  test('4. 메일 주소는 메일 프로그램', () => {
    expect(decide('mailto:help@example.com')).toEqual({ kind: 'external' })
  })

  test.each(['file:///C:/Windows/win.ini', 'javascript:alert(1)', 'data:text/html,x', 'kakaotalk://x', '::', 'blob:https://ads.example.net/1', 'blob:null/1'])(
    '5. 그 밖의 형식은 거부: %s',
    (url) => {
      expect(decide(url)).toEqual({ kind: 'deny' })
    }
  )
})

test('화면은 웹 주소로만 이동하고, 빈 화면은 팝업에서만 허용한다', () => {
  for (const popup of [true, false]) {
    expect(isNavigationAllowed('https://example.com/', popup, HOME)).toBe(true)
    for (const url of ['file:///C:/x', 'data:text/html,x', 'mailto:a@b.c']) {
      expect(isNavigationAllowed(url, popup, HOME)).toBe(false)
    }
  }
  expect(isNavigationAllowed('about:blank', true, HOME)).toBe(true)
  expect(isNavigationAllowed('about:blank#x', true, HOME)).toBe(true)
  expect(isNavigationAllowed('about:blankx', true, HOME)).toBe(false)
  expect(isNavigationAllowed('about:blank', false, HOME)).toBe(false)
})

test('blob 화면은 만든 곳이 지금 화면과 같은 origin일 때만 허용한다', () => {
  for (const popup of [true, false]) {
    const allowed = (url: string, current: string = HOME): boolean =>
      isNavigationAllowed(url, popup, current)
    expect(allowed('blob:https://app.example.com/1')).toBe(true)
    expect(allowed('blob:https://app.example.com:8443/1')).toBe(false)
    expect(allowed('blob:http://app.example.com/1')).toBe(false)
    expect(allowed('blob:https://ads.example.net/1')).toBe(false)
    expect(allowed('blob:null/1')).toBe(false)
    expect(allowed('blob:null/1', 'about:blank')).toBe(false)
    expect(allowed('blob:https://app.example.com/1', '')).toBe(false)
    expect(allowed('blob:blob:https://app.example.com/1')).toBe(false)
  }
})

test('mailto만 메일 주소로 본다', () => {
  expect(isMailLink('mailto:help@example.com?subject=a')).toBe(true)
  for (const url of ['mailtox:a@b.c', 'https://mailto:x@example.com/', 'ms-mailto:a', 'x', '']) {
    expect(isMailLink(url)).toBe(false)
  }
})

test('정한 시간이 지나기 전에는 한 번만 허용한다', () => {
  let now = 0
  const allow = createRateLimit(2000, () => now)
  expect(allow()).toBe(true)
  now = 1999
  expect(allow()).toBe(false)
  // 막힌 시도는 기다리는 시간을 늘리지 않는다.
  now = 2000
  expect(allow()).toBe(true)
  expect(allow()).toBe(false)
})

describe('decidePanelOpen(빠른 채팅 창)', () => {
  const panel = (url: string, overrides: Partial<WindowOpenRequest> = {}): unknown =>
    decidePanelOpen(request(url, overrides), 'a', HOME, SITES)

  test('대표 도메인이 같아도 등록하지 않은 링크는 탭에서 연다', () => {
    expect(panel('https://wiki.example.co.kr/page')).toEqual({ kind: 'tab' })
  })

  test('밖의 링크도 탭에서 연다', () => {
    expect(panel('https://other.example.net/x')).toEqual({ kind: 'tab' })
  })

  test('등록한 다른 사이트는 그 사이트의 탭에서 연다', () => {
    expect(panel(C.url)).toEqual({ kind: 'site-tab', siteId: 'c' })
  })

  test.each<[string, string, Partial<WindowOpenRequest>]>([
    ['같은 origin의 링크', 'https://app.example.com/file', {}],
    ['이름을 붙인 창', 'https://auth.example.co.kr/', { frameName: 'authPop' }],
    ['크기를 정한 창', 'https://auth.example.co.kr/', { disposition: 'new-window' }],
    ['POST', 'https://auth.example.co.kr/', { hasPostBody: true }],
    ['빈 창', 'about:blank', {}]
  ])('%s은 탭과 같이 로그인을 함께 쓰는 화면', (_name, url, overrides) => {
    expect(panel(url, overrides)).toEqual({ kind: 'child' })
  })

  test('메일 주소는 기본 프로그램으로 연다', () => {
    expect(panel('mailto:a@example.co.kr')).toEqual({ kind: 'external' })
  })
})

describe('keepInSpace', () => {
  const siteTab = { kind: 'site-tab', siteId: 'b' } as const

  test('계정 탭에서 연 다른 등록 사이트는 그 탭의 로그인 공간에 남긴다', () => {
    expect(keepInSpace(siteTab, true)).toEqual({ kind: 'child' })
  })

  test('보통 탭과 다른 결정은 그대로다', () => {
    expect(keepInSpace(siteTab, false)).toEqual(siteTab)
    expect(keepInSpace({ kind: 'tab' }, true)).toEqual({ kind: 'tab' })
  })
})

test('새 탭을 요청한 링크는 탭으로, 크기를 정한 팝업과 Shift+클릭은 새 창으로 연다', () => {
  expect(['foreground-tab', 'background-tab', 'new-window', 'default'].map(opensAsTab)).toEqual([
    true,
    true,
    false,
    false
  ])
})
