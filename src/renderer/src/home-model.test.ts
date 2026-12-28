import { describe, expect, test } from 'vitest'
import { testSite } from '../../shared/test-site'
import type { Site } from '../../shared/types'
import { buildHomeModel, dropProject, dropSite, swapSite, moveSite, siteLabel } from './home-model'

const site = (id: string, overrides: Partial<Site>): Site =>
  testSite(id, `https://${id}.example.com/`, overrides)
const ids = (sites: readonly Site[]): string[] => sites.map((one) => one.id)

describe('buildHomeModel', () => {
  test('행은 개발, 운영, 공통 순서이고 빈 행은 없다', () => {
    const { projects } = buildHomeModel([
      site('c', { project: 'P', env: 'common', order: 0 }),
      site('p', { project: 'P', env: 'prod', order: 1 }),
      site('d', { project: 'P', env: 'dev', order: 2 }),
      site('q', { project: 'Q', env: 'prod', order: 3 })
    ])
    expect(projects.map(({ name, rows }) => [name, rows.map((row) => row.env)])).toEqual([
      ['P', ['dev', 'prod', 'common']],
      ['Q', ['prod']]
    ])
  })

  test('사이트와 프로젝트는 order 순서이고 입력은 바꾸지 않는다', () => {
    const sites = [
      site('late', { order: 3 }),
      site('z2', { project: 'Z', env: 'dev', order: 2 }),
      site('a', { project: 'A', env: 'dev', order: 4 }),
      site('z1', { project: 'Z', env: 'dev', order: 1 }),
      site('early', { order: 0 })
    ]
    const model = buildHomeModel(Object.freeze(sites) as Site[])
    expect(ids(model.common)).toEqual(['early', 'late'])
    expect(model.projects.map((project) => project.name)).toEqual(['Z', 'A'])
    expect(ids(model.projects[0].rows[0].sites)).toEqual(['z1', 'z2'])
  })

  test('즐겨찾기는 공통 업무와 프로젝트에도 그대로 남는다', () => {
    const model = buildHomeModel([
      site('b', { project: 'P', env: 'dev', favorite: true, order: 1 }),
      site('a', { favorite: true, order: 0 })
    ])
    expect(ids(model.favorites)).toEqual(['a', 'b'])
    expect(ids(model.common)).toEqual(['a'])
    expect(ids(model.projects[0].rows[0].sites)).toEqual(['b'])
  })

  test('사이트가 없으면 모두 비어 있다', () => {
    expect(buildHomeModel([])).toEqual({ favorites: [], common: [], projects: [] })
  })
})

describe('moveSite', () => {
  const sites = [
    site('a', { order: 0 }),
    site('p', { project: 'P', order: 1 }),
    site('b', { order: 2 })
  ]
  const peers = [sites[0], sites[2]]

  test('같은 묶음의 이웃과만 자리를 바꾼다', () => {
    expect(moveSite(sites, peers, 'b', -1)).toEqual(['b', 'p', 'a'])
    expect(moveSite(sites, peers, 'a', 1)).toEqual(['b', 'p', 'a'])
  })

  test('묶음의 끝이거나 묶음에 없으면 null이다', () => {
    expect(moveSite(sites, peers, 'a', -1)).toBeNull()
    expect(moveSite(sites, peers, 'b', 1)).toBeNull()
    expect(moveSite(sites, peers, 'p', 1)).toBeNull()
  })
})

describe('dropSite', () => {
  const sites = [
    site('a', { order: 0 }),
    site('p', { project: 'P', order: 1 }),
    site('b', { order: 2 }),
    site('c', { order: 3 })
  ]
  const peers = [sites[0], sites[2], sites[3]]

  test('놓은 자리로 옮기고 묶음 밖의 사이트는 제자리에 둔다', () => {
    expect(dropSite(sites, peers, 'a', 'c')).toEqual(['b', 'p', 'c', 'a'])
    expect(dropSite(sites, peers, 'c', 'a')).toEqual(['c', 'p', 'a', 'b'])
  })

  test('제자리이거나 다른 묶음이면 null이다', () => {
    expect(dropSite(sites, peers, 'a', 'a')).toBeNull()
    expect(dropSite(sites, peers, 'a', 'p')).toBeNull()
    expect(dropSite(sites, peers, 'gone', 'a')).toBeNull()
  })
})

describe('swapSite', () => {
  const sites = [
    site('a', { order: 0 }),
    site('p', { project: 'P', order: 1 }),
    site('b', { order: 2 }),
    site('c', { order: 3 })
  ]
  const peers = [sites[0], sites[2], sites[3]]

  test('놓은 자리의 사이트와 맞바꾸고 나머지는 제자리에 둔다', () => {
    expect(swapSite(sites, peers, 'a', 'c')).toEqual(['c', 'p', 'b', 'a'])
    expect(swapSite(sites, peers, 'c', 'a')).toEqual(['c', 'p', 'b', 'a'])
  })

  test('제자리이거나 다른 묶음이면 null이다', () => {
    expect(swapSite(sites, peers, 'a', 'a')).toBeNull()
    expect(swapSite(sites, peers, 'a', 'p')).toBeNull()
  })
})

describe('dropProject', () => {
  const sites = [
    site('x1', { project: 'X', order: 0 }),
    site('common', { order: 1 }),
    site('y1', { project: 'Y', order: 2 }),
    site('x2', { project: 'X', order: 3 }),
    site('z1', { project: 'Z', order: 4 })
  ]

  test('프로젝트의 사이트를 함께 옮기고 안의 순서와 공통 업무의 자리는 그대로다', () => {
    expect(dropProject(sites, 'Z', 'X')).toEqual(['z1', 'common', 'x1', 'x2', 'y1'])
    expect(dropProject(sites, 'X', 'Y')).toEqual(['y1', 'common', 'x1', 'x2', 'z1'])
  })

  test('제자리이거나 모르는 프로젝트면 null이다', () => {
    expect(dropProject(sites, 'X', 'X')).toBeNull()
    expect(dropProject(sites, 'X', 'W')).toBeNull()
  })
})

test('프로젝트 사이트의 이름에는 프로젝트를 붙이고, 이미 들어 있으면 붙이지 않는다', () => {
  expect(siteLabel(site('a', { name: '웹메일' }))).toBe('웹메일')
  expect(siteLabel(site('a', { name: 'CRM', project: 'ATLAS' }))).toBe('ATLAS CRM')
  expect(siteLabel(site('a', { name: 'ATLAS 관리자', project: 'ATLAS' }))).toBe('ATLAS 관리자')
})
