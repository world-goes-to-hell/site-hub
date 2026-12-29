import { describe, expect, it } from 'vitest'
import { findScreen, parseScreen, screenPathOf, screenTarget, screenUrl } from './screens'
import { testSite } from './test-site'

const site = testSite('a', 'https://ex.co.kr/main', { scope: '/main' })

describe('screenPathOf', () => {
  it('서버 뒤의 경로, 검색 값, # 뒤를 남긴다', () => {
    expect(screenPathOf('https://ex.co.kr/main/a/b?id=1#x', site)).toBe('/main/a/b?id=1#x')
  })

  it('경로에 붙은 세션 값은 남기지 않는다', () => {
    expect(screenPathOf('https://ex.co.kr/main/a.do;jsessionid=AB?x=1', site)).toBe(
      '/main/a.do?x=1'
    )
  })

  it('서버가 다르게 읽을 수 있는 경로는 null이다', () => {
    expect(screenPathOf('https://ex.co.kr/main/..;/a', site)).toBeNull()
  })

  it('다른 서버의 화면은 null이다', () => {
    expect(screenPathOf('https://sso.ex.co.kr/main', site)).toBeNull()
    expect(screenPathOf('about:blank', site)).toBeNull()
  })

  it('너무 긴 주소는 null이다', () => {
    expect(screenPathOf(`https://ex.co.kr/main?q=${'a'.repeat(3000)}`, site)).toBeNull()
  })
})

describe('screenUrl', () => {
  it('지금 등록한 서버 주소에 붙인다', () => {
    const moved = { ...site, url: 'http://localhost:3000/main' }
    expect(screenUrl(moved, '/main/a?id=1')).toBe('http://localhost:3000/main/a?id=1')
  })

  it("'//'로 시작해도 다른 서버가 되지 않는다", () => {
    expect(screenUrl(site, '//evil.example/a')).toBe('https://ex.co.kr//evil.example/a')
  })

  it("'/'로 시작하지 않으면 null이다", () => {
    expect(screenUrl(site, '@evil.example')).toBeNull()
    expect(screenUrl(site, '')).toBeNull()
  })
})

describe('findScreen', () => {
  const screen = { id: '1', siteId: 'a', name: '목록', path: '/main/list' }

  it('같은 사이트의 같은 화면을 찾는다', () => {
    expect(findScreen([screen], site, 'https://ex.co.kr/main/list')).toBe(screen)
    expect(findScreen([screen], site, 'https://ex.co.kr/main/list?page=2')).toBeUndefined()
    expect(findScreen([screen], { ...site, id: 'b' }, 'https://ex.co.kr/main/list')).toBeUndefined()
  })
})

describe('parseScreen', () => {
  const valid = { id: '1', siteId: 'a', name: '목록', path: '/main/list' }

  it('형식이 맞으면 필요한 값만 남긴다', () => {
    expect(parseScreen({ ...valid, extra: true })).toEqual(valid)
  })

  it('빠졌거나 형식이 다르면 null이다', () => {
    expect(parseScreen({ ...valid, path: 'main' })).toBeNull()
    expect(parseScreen({ ...valid, name: ' ' })).toBeNull()
    expect(parseScreen({ ...valid, siteId: 1 })).toBeNull()
    expect(parseScreen(null)).toBeNull()
  })
})

describe('screenTarget', () => {
  const dev = testSite('dev', 'https://dev.ex.co.kr/app', { scope: '/app' })
  const sites = [site, dev]
  const saved = { id: 's1', siteId: 'a', name: '목록', path: '/main/list' }

  it('보고 있는 화면이 속한 사이트와 경로, 저장해 둔 바로 가기를 돌려준다', () => {
    const tab = { siteId: 'a', url: 'https://ex.co.kr/main/list' }
    expect(screenTarget(tab, sites, [saved])).toEqual({ site, path: '/main/list', saved })
    expect(screenTarget(tab, sites, [])).toEqual({ site, path: '/main/list' })
  })

  it('탭의 사이트와 다른 등록 사이트의 화면이면 그 사이트로 본다', () => {
    const tab = { siteId: 'a', url: 'https://dev.ex.co.kr/app/x' }
    expect(screenTarget(tab, sites, [])).toEqual({ site: dev, path: '/app/x' })
  })

  it('임시 탭이거나 등록한 사이트의 화면이 아니면 null이다', () => {
    expect(screenTarget({ siteId: null, url: 'https://ex.co.kr/main/a' }, sites, [])).toBeNull()
    expect(screenTarget({ siteId: 'a', url: 'https://sso.ex.co.kr/login' }, sites, [])).toBeNull()
  })
})
