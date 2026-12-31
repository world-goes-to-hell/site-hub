import { describe, expect, it } from 'vitest'
import { testSite } from '../../shared/test-site'
import { pickSite } from './pick-site'

const dev = testSite('dev', 'https://ex.co.kr/dev/', { env: 'dev', scope: '/dev', name: '주문' })
const old = testSite('old', 'https://ex.co.kr/dev/old/list', { env: 'dev', scope: '/dev/old', name: '옛 주문' })
const prod = testSite('prod', 'https://ex.co.kr/prod/', { env: 'prod', scope: '/prod', name: '주문' })
const wiki = testSite('wiki', 'https://wiki.ex.co.kr/', { env: 'common', name: '위키' })
const sites = [dev, old, prod, wiki]
const pick = (wanted: string, path?: string) => pickSite(wanted, path, sites)
const opened = (site: object, address: string) => ({ ok: true, value: { site, address } })

describe('pickSite', () => {
  it('id, 하나뿐인 이름, 등록한 주소로 찾는다', () => {
    expect(pick('dev')).toEqual(opened(dev, dev.url))
    expect(pick('dev', '/dev/a')).toEqual(opened(dev, 'https://ex.co.kr/dev/a'))
    expect(pick('옛 주문')).toEqual(opened(old, old.url))
    expect(pick('https://ex.co.kr/prod/')).toEqual(opened(prod, prod.url))
  })

  it('개발 사이트 안의 주소는 가장 가까운 사이트로 연다', () => {
    expect(pick('https://ex.co.kr/dev/a?b=1')).toEqual(opened(dev, 'https://ex.co.kr/dev/a?b=1'))
    expect(pick('https://ex.co.kr/dev/old/b')).toEqual(opened(old, 'https://ex.co.kr/dev/old/b'))
  })

  it('이름이 여럿이거나, 운영의 다른 주소이거나, 모르는 주소이면 열지 않는다', () => {
    expect(pick('주문')).toMatchObject({ ok: false, reason: expect.stringContaining('여럿') })
    for (const wanted of [
      'https://ex.co.kr/prod/a',
      'https://ex.co.kr/dev/..;/prod/',
      'https://ex.co.kr/other',
      'https://wiki.ex.co.kr/',
      '위키',
      'none'
    ]) {
      expect(pick(wanted).ok, wanted).toBe(false)
    }
  })

  it('주소와 경로를 함께 주면 그 경로를 열고, 규칙은 똑같이 지킨다', () => {
    const list = 'https://ex.co.kr/dev/list'
    expect(pick(list, '/dev/list')).toEqual(opened(dev, list))
    expect(pick(dev.url, '/dev/list')).toEqual(opened(dev, list))
    expect(pick(dev.url, '/prod/a').ok).toBe(false)
    expect(pick(prod.url, '/prod/a').ok).toBe(false)
  })
})
