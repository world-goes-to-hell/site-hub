import { describe, expect, it } from 'vitest'
import { otherOf, pairHas, pairOf, splitTargets } from './split-view'
import type { Env, Site } from './types'

const site = (id: string, env: Env, name: string, project: string | null = 'ATLAS'): Site => ({
  id, env, name, project, order: 0, url: 'https://atlas.example.co.kr/', scope: '', color: 'navy',
  favorite: false, autoOpen: false, notify: false
})
const sites = [
  site('d1', 'dev', '홈페이지'),
  site('p2', 'prod', '관리자'),
  site('p1', 'prod', '홈페이지'),
  site('x', 'prod', '홈페이지', 'ORION'),
  site('c', 'common', '메일', null)
]

describe('나란히 보기', () => {
  it('개발은 왼쪽, 운영은 오른쪽에 두고 그 밖에는 보던 탭을 왼쪽에 둔다', () => {
    expect(pairOf({ id: 'p', env: 'prod' }, { id: 'd', env: 'dev' })).toEqual({ left: 'd', right: 'p' })
    expect(pairOf({ id: 'd', env: 'dev' }, { id: 'p', env: 'prod' })).toEqual({ left: 'd', right: 'p' })
    expect(pairOf({ id: 'a', env: 'common' }, { id: 'b', env: 'dev' })).toEqual({ left: 'a', right: 'b' })
  })

  it('짝에 든 탭인지와 반대쪽을 안다', () => {
    const pair = { left: 'a', right: 'b' }
    expect([pairHas(pair, 'a'), pairHas(pair, 'c'), pairHas(pair, null), pairHas(null, 'a')]).toEqual([
      true, false, false, false
    ])
    expect([otherOf(pair, 'a'), otherOf(pair, 'b')]).toEqual(['b', 'a'])
  })

  it('같은 프로젝트의 반대쪽 환경을 이름이 같은 것부터, 그다음 열어 둔 탭을 고르게 한다', () => {
    const tabs = [
      { id: 't1', siteId: 'd1' },
      { id: 't2', siteId: 'p1' },
      { id: 't3', siteId: 'c' },
      { id: 't4', siteId: null }
    ]
    expect(splitTargets(tabs[0], tabs, sites)).toEqual([
      { kind: 'site', id: 'p1' },
      { kind: 'site', id: 'p2' },
      { kind: 'tab', id: 't3' },
      { kind: 'tab', id: 't4' }
    ])
    expect(splitTargets(tabs[2], [tabs[2]], sites)).toEqual([])
  })
})

it('상대 환경 사이트라도 다른 계정으로 연 탭은 고를 수 있다', () => {
  const tabs = [
    { id: 't1', siteId: 'd1' },
    { id: 't2', siteId: 'p1', account: '김' }
  ]
  expect(splitTargets(tabs[0], tabs, sites)).toContainEqual({ kind: 'tab', id: 't2' })
})
