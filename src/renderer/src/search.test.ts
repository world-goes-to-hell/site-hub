import { describe, expect, test } from 'vitest'
import { testSite } from '../../shared/test-site'
import { paletteItems, searchSites } from './search'

const gitlab = testSite('gitlab', 'https://repo.example.co.kr/', { name: 'GitLab', order: 0 })
const prod = testSite('prod', 'https://atlas.example.co.kr/main', {
  name: '홈페이지',
  project: 'ATLAS',
  env: 'prod',
  order: 1
})
const mail = testSite('mail', 'https://mail.example.co.kr/', {
  name: '웹메일',
  favorite: true,
  order: 2
})
const wiki = testSite('wiki', 'https://docs.example.co.kr/gitlab-guide', {
  name: '안내서',
  order: 3
})
const sites = [wiki, mail, prod, gitlab]
const ids = (query: string): string[] => searchSites(query, sites).map((site) => site.id)

describe('paletteItems의 화면 바로 가기', () => {
  const screens = [
    { id: 's1', siteId: 'prod', name: '게시판 목록', path: '/main/board' },
    { id: 's2', siteId: 'gone', name: '게시판 지난 것', path: '/x' }
  ]
  const keys = (query: string): string[] =>
    paletteItems(query, sites, screens).map((item) =>
      item.kind === 'screen' ? item.screen.id : item.kind === 'site' ? item.site.id : item.kind
    )

  test('이름이나 사이트 이름으로 찾고, 사이트가 없는 것은 빼놓는다', () => {
    expect(keys('게시판')).toEqual(['s1', 'web'])
    expect(keys('ATLAS')).toEqual(['prod', 's1', 'web'])
  })

  test('검색어가 없으면 사이트 뒤에 보여 준다', () => {
    expect(keys('').at(-1)).toBe('s1')
    expect(keys('')).toHaveLength(sites.length + 1)
  })
})

describe('searchSites', () => {
  test('이름의 일부를 대소문자 구분 없이 찾는다', () => {
    expect(ids('LAB')).toContain('gitlab')
    expect(ids('메일')).toEqual(['mail'])
  })

  test('프로젝트 이름으로도 찾는다', () => {
    expect(ids('atlas')).toEqual(['prod'])
  })

  test('주소로도 찾는다', () => {
    expect(ids('repo.exam')).toEqual(['gitlab'])
  })

  test('화면에 보이는 "프로젝트 이름" 그대로 입력해도 찾는다', () => {
    expect(ids('atlas 홈')).toEqual(['prod'])
  })

  test('이름이 일치하는 사이트를 주소만 일치하는 사이트보다 먼저 보여 준다', () => {
    expect(ids('gitlab')).toEqual(['gitlab', 'wiki'])
  })

  test('빈 검색어는 즐겨찾기를 먼저 보여 주고 나머지는 순서대로 둔다', () => {
    expect(ids('  ')).toEqual(['mail', 'gitlab', 'prod', 'wiki'])
  })

  test('일치하는 것이 없으면 비어 있다', () => {
    expect(ids('없는 사이트')).toEqual([])
  })

  test('받은 목록은 바꾸지 않는다', () => {
    ids('')
    expect(sites).toEqual([wiki, mail, prod, gitlab])
  })
})

describe('paletteItems', () => {
  const kinds = (query: string): string[] =>
    paletteItems(query, sites).map((item) => (item.kind === 'site' ? item.site.id : item.kind))

  test('검색어는 사이트를 먼저 보여 주고 끝에 웹 검색을 둔다', () => {
    expect(kinds(' 회의실 예약 ')).toEqual(['web'])
    expect(kinds('gitlab')).toEqual(['gitlab', 'wiki', 'web'])
    expect(kinds(' ')).not.toContain('web')
  })

  test('http로 시작하는 주소는 그 주소 열기를 맨 앞에 둔다', () => {
    expect(paletteItems('https://mail.example.co.kr/', sites)[0]).toEqual({
      kind: 'address',
      text: 'https://mail.example.co.kr/',
      url: 'https://mail.example.co.kr/'
    })
    expect(kinds('https://mail.example.co.kr/')).toEqual(['address', 'mail'])
  })

  test('scheme이 없는 입력은 등록한 사이트를 먼저 보여 준다', () => {
    expect(kinds('mail.example')).toEqual(['mail', 'address'])
  })

  test('열 수 없는 주소는 항목을 만들지 않는다', () => {
    expect(kinds('javascript:alert(1)')).toEqual([])
  })
})
