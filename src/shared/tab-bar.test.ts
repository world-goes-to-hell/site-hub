import { describe, expect, it } from 'vitest'
import { activeAfterClose, barTabs, commonTabs } from './tab-bar'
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
