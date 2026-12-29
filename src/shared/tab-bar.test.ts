import { describe, expect, it } from 'vitest'
import { activeAfterClose, barTabs, commonTabs, moveInBar, placeBefore } from './tab-bar'
import { testSite } from './test-site'

const sites = [
  testSite('mail', 'https://mail.example.co.kr/'),
  testSite('board', 'https://board.example.co.kr/'),
  testSite('dev', 'https://dev.example.co.kr/', { project: 'ATLAS', env: 'dev' }),
  testSite('prod', 'https://www.example.co.kr/', { project: 'ATLAS', env: 'prod' }),
  testSite('docs', 'https://docs.example.co.kr/', { project: 'ATLAS' })
]

const tab = (id: string, siteId: string | null) => ({ id, siteId })

describe('barTabs', () => {
  it('공통 업무 사이트의 탭은 탭 줄에서 뺀다', () => {
    const tabs = [tab('1', 'mail'), tab('2', 'dev'), tab('3', null), tab('4', 'board')]
    expect(barTabs(tabs, sites).map(({ id }) => id)).toEqual(['2', '3'])
  })

  it('환경이 공통이어도 프로젝트에 속한 사이트는 남긴다', () => {
    expect(barTabs([tab('1', 'docs')], sites)).toEqual([tab('1', 'docs')])
  })

  it('새 창에서 옮겨 온 탭은 공통 업무 사이트여도 남긴다', () => {
    const moved = { ...tab('2', 'mail'), fromPopup: true }
    expect(barTabs([tab('1', 'mail'), moved], sites)).toEqual([moved])
  })

  it('목록에 없는 사이트의 탭은 닫을 수 있게 남긴다', () => {
    expect(barTabs([tab('1', 'gone')], sites)).toEqual([tab('1', 'gone')])
  })
})

describe('commonTabs', () => {
  it('열려 있는 공통 업무 사이트와 그 탭을 알려 준다', () => {
    const tabs = [tab('1', 'mail'), tab('2', 'dev'), tab('3', null), tab('4', 'board')]
    expect([...commonTabs(tabs, sites)]).toEqual([
      ['mail', '1'],
      ['board', '4']
    ])
  })
})

describe('새 창에서 옮겨 온 탭', () => {
  const moved = { ...tab('2', 'mail'), fromPopup: true }

  it('왼쪽 목록의 사이트는 원래 탭을 가리킨다', () => {
    expect([...commonTabs([moved, tab('1', 'mail')], sites)]).toEqual([['mail', '1']])
    expect([...commonTabs([moved], sites)]).toEqual([])
  })

  it('닫으면 탭 줄의 옆 탭으로 간다', () => {
    expect(activeAfterClose([tab('1', 'dev'), moved], sites, '2')).toBe('1')
  })
})

describe('새 창으로 떼어 낸 탭', () => {
  const torn = { ...tab('2', 'dev'), detached: true }

  it('탭 줄에 보이지 않는다', () => {
    expect(barTabs([tab('1', 'prod'), torn], sites)).toEqual([tab('1', 'prod')])
  })

  it('옆 탭을 닫아도 보여 줄 탭으로 고르지 않는다', () => {
    expect(activeAfterClose([tab('1', 'prod'), torn, tab('3', null)], sites, '1')).toBe('3')
    expect(activeAfterClose([tab('1', 'prod'), torn], sites, '1')).toBeNull()
  })
})

describe('placeBefore', () => {
  const tabs = [tab('a', null), tab('b', null), tab('c', null)]
  const ids = (list: readonly { id: string }[]): string => list.map(({ id }) => id).join('')

  it('고른 탭의 앞이나 맨 끝에 놓는다', () => {
    expect(ids(placeBefore(tabs, 'c', 'a'))).toBe('cab')
    expect(ids(placeBefore(tabs, 'a', 'c'))).toBe('bac')
    expect(ids(placeBefore(tabs, 'a', null))).toBe('bca')
  })

  it('자리가 그대로거나 모르는 탭이면 받은 목록을 돌려준다', () => {
    expect(placeBefore(tabs, 'a', 'b')).toBe(tabs)
    expect(placeBefore(tabs, 'c', null)).toBe(tabs)
    expect(placeBefore(tabs, 'a', 'a')).toBe(tabs)
    expect(placeBefore(tabs, 'x', 'a')).toBe(tabs)
    expect(placeBefore(tabs, 'a', 'x')).toBe(tabs)
  })
})

describe('activeAfterClose', () => {
  const tabs = [tab('d', 'dev'), tab('m', 'mail'), tab('p', 'prod'), tab('t', null)]

  it('공통 업무 사이트를 닫으면 홈이다', () => {
    expect(activeAfterClose(tabs, sites, 'm')).toBeNull()
  })

  it('탭을 닫으면 공통 업무 사이트를 건너뛰고 오른쪽 탭으로 간다', () => {
    expect(activeAfterClose(tabs, sites, 'd')).toBe('p')
  })

  it('오른쪽에 탭이 없으면 왼쪽 탭으로 간다', () => {
    expect(activeAfterClose(tabs, sites, 't')).toBe('p')
  })

  it('남는 탭이 없으면 홈이다', () => {
    expect(activeAfterClose([tab('m', 'mail'), tab('d', 'dev')], sites, 'd')).toBeNull()
  })

  it('모르는 탭이면 홈이다', () => {
    expect(activeAfterClose(tabs, sites, 'x')).toBeNull()
  })
})

describe('moveInBar', () => {
  const tabs = [tab('1', 'dev'), tab('2', 'mail'), tab('3', null)]
  const ids = (moved: readonly { id: string }[]): string[] => moved.map(({ id }) => id)

  it('탭 줄의 옆 탭과 자리를 바꾸고, 공통 업무 탭은 건너뛴다', () => {
    expect(ids(moveInBar(tabs, sites, '3', -1))).toEqual(['3', '2', '1'])
    expect(ids(moveInBar(tabs, sites, '1', 1))).toEqual(['3', '2', '1'])
  })

  it('끝이거나 탭 줄에 없으면 그대로다', () => {
    expect(moveInBar(tabs, sites, '1', -1)).toBe(tabs)
    expect(moveInBar(tabs, sites, '3', 1)).toBe(tabs)
    expect(moveInBar(tabs, sites, '2', 1)).toBe(tabs)
  })
})

it('공통 업무 사이트라도 다른 계정으로 연 탭은 탭 줄에 둔다', () => {
  const site = testSite('a', 'https://ex.co.kr/', { project: null })
  const tabs = [
    { id: '1', siteId: 'a' },
    { id: '2', siteId: 'a', account: '김' }
  ]
  expect(barTabs(tabs, [site]).map(({ id }) => id)).toEqual(['2'])
  expect(commonTabs(tabs, [site])).toEqual(new Map([['a', '1']]))
})
