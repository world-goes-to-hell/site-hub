import { describe, expect, it } from 'vitest'
import {
  findDevCounterpart,
  findProdCounterpart,
  isOriginChange,
  resolveAddressInput,
  validateSiteInput,
  webSearchUrl
} from './site-rules'
import { testSite } from './test-site'
import type { SiteInput } from './types'
import { canAutofill, matchSite, screenEnv } from './url-match'

const p3000 = testSite('p3000', 'https://dev.ex.co.kr:3000', { env: 'dev' })
const httpSite = testSite('http', 'http://intra.ex.co.kr:8080')

const base: SiteInput = {
  name: '그룹웨어',
  url: 'https://ex.co.kr',
  scope: '',
  project: null,
  env: 'common',
  favorite: false,
  color: 'navy',
  autoOpen: false,
  notify: false
}

function urlOf(result: ReturnType<typeof resolveAddressInput>): string {
  if (result.kind !== 'site' && result.kind !== 'temp') {
    throw new Error(`url이 없는 결과: ${result.kind}`)
  }
  return result.url
}

function scopeOf(input: Partial<SiteInput>): string {
  const result = validateSiteInput({ ...base, ...input })
  if (!result.ok) throw new Error(result.reason)
  return result.value.scope
}

describe('validateSiteInput', () => {
  it('이름이 비었거나 http(s) 주소가 아니거나 계정이 든 주소는 거절한다', () => {
    expect(validateSiteInput({ ...base, name: '  ' }).ok).toBe(false)
    expect(validateSiteInput({ ...base, url: 'ftp://x' }).ok).toBe(false)
    expect(validateSiteInput({ ...base, url: 'https://id:pw@ex.co.kr' }).ok).toBe(false)
    expect(validateSiteInput({ ...base, url: 'https://id@ex.co.kr' }).ok).toBe(false)
    expect(validateSiteInput({ ...base, url: 'ex.co.kr' }).ok).toBe(false)
    expect(validateSiteInput({ ...base, url: 'http://' }).ok).toBe(false)
  })

  it('이름, 주소, 프로젝트의 앞뒤 공백을 떼고 원본은 바꾸지 않는다', () => {
    const input = { ...base, name: ' 웹 ', url: ' https://ex.co.kr ', project: '  ' }
    const result = validateSiteInput(input)
    expect(result).toEqual({
      ok: true,
      value: { ...base, name: '웹', url: 'https://ex.co.kr', scope: '/', project: null }
    })
    expect(input.name).toBe(' 웹 ')
  })

  it('scope가 비면 첫 경로를 넣는다', () => {
    expect(scopeOf({ url: 'https://ex.co.kr/main/x' })).toBe('/main')
  })

  it("scope의 앞에 '/'를 붙이고 끝의 '/'를 뗀다", () => {
    expect(scopeOf({ url: 'https://ex.co.kr/a/b/c', scope: 'a/b/' })).toBe('/a/b')
    expect(scopeOf({ url: 'https://ex.co.kr/a', scope: '/' })).toBe('/')
  })

  it('scope를 주소와 같은 인코딩으로 맞춘다', () => {
    expect(scopeOf({ url: 'https://ex.co.kr/자료/x', scope: '/자료' })).toBe('/%EC%9E%90%EB%A3%8C')
  })

  it('시작 주소가 scope 밖이면 거절한다', () => {
    const outside = { ...base, url: 'https://ex.co.kr/a/x', scope: '/b' }
    expect(validateSiteInput(outside).ok).toBe(false)
    expect(validateSiteInput({ ...base, url: 'https://ex.co.kr/ab', scope: '/a' }).ok).toBe(false)
  })

  it.each(['/a/..', '/a/%2e%2e', '/./a', '//a', '/a?x=1', '/a#x', '/a\\b', '/a%2Fb', '/a;v=1'])(
    '넓어지거나 모호해지는 scope %s는 거절한다',
    (scope) => {
      expect(validateSiteInput({ ...base, url: 'https://ex.co.kr/a', scope }).ok).toBe(false)
    }
  )

  it("탭이나 줄바꿈이 섞여 '..'가 되는 scope는 거절한다", () => {
    for (const scope of ['/a/.\t.', '/a/.\n.', '/a/.\r.']) {
      expect(validateSiteInput({ ...base, url: 'https://ex.co.kr/a', scope }).ok).toBe(false)
    }
  })

  it('시작 주소에 jsessionid가 붙어도 첫 경로로 등록한다', () => {
    expect(scopeOf({ url: 'https://ex.co.kr/main;jsessionid=AB12' })).toBe('/main')
  })
})

describe('resolveAddressInput', () => {
  it('등록한 사이트의 주소는 그 사이트로 연다', () => {
    expect(resolveAddressInput('dev.ex.co.kr:3000/x', [p3000])).toEqual({
      kind: 'site',
      siteId: 'p3000',
      url: 'https://dev.ex.co.kr:3000/x'
    })
  })

  it('scheme 없이 호스트만 입력하면 등록한 scheme과 시작 주소를 쓴다', () => {
    expect(urlOf(resolveAddressInput('intra.ex.co.kr:8080', [httpSite]))).toBe(httpSite.url)
  })

  it('같은 주소를 두 번 등록했으면 보고 있는 사이트로 연다', () => {
    const admin = testSite('admin', 'https://dup.ex.co.kr/main', { order: 1 })
    const user = testSite('user', 'https://dup.ex.co.kr/main', { order: 2 })
    const target = (text: string, current?: string): unknown =>
      resolveAddressInput(text, [admin, user], current)
    for (const text of ['https://dup.ex.co.kr/main/x', 'dup.ex.co.kr/main/x']) {
      expect(target(text, 'user')).toMatchObject({ kind: 'site', siteId: 'user' })
      expect(target(text)).toMatchObject({ kind: 'site', siteId: 'admin' })
      expect(target(text, 'gone')).toMatchObject({ kind: 'site', siteId: 'admin' })
    }
  })

  it('직접 적은 scheme은 바꾸지 않는다', () => {
    expect(resolveAddressInput('https://intra.ex.co.kr:8080/x', [httpSite])).toEqual({
      kind: 'temp',
      url: 'https://intra.ex.co.kr:8080/x'
    })
  })

  it('등록하지 않은 주소는 임시 탭이다', () => {
    expect(resolveAddressInput('example.org', [])).toEqual({
      kind: 'temp',
      url: 'https://example.org/'
    })
    for (const text of ['localhost:5173', '192.168.0.10/x', 'intra:8080', '[::1]:3000']) {
      expect(resolveAddressInput(text, []).kind).toBe('temp')
    }
  })

  it('주소 모양이 아니면 검색이다', () => {
    for (const text of ['자료실', '1.5', 'ex.co.kr 로그인', 'user@ex.co.kr', 'error: x', 'a.b:99999']) {
      expect(resolveAddressInput(text, [])).toEqual({ kind: 'search', query: text })
    }
  })

  it('http(s)가 아닌 scheme, 계정이 든 주소, 빈 입력은 거절한다', () => {
    for (const bad of [
      'javascript:alert(1)',
      'JavaScript: alert(1)',
      'file:///c:/x',
      'data:text/html,x',
      'about:blank',
      'ftp://ex.co.kr',
      'mailto:a@ex.co.kr',
      'https://ex.co.kr@evil.example/',
      'http://',
      '   '
    ]) {
      expect(resolveAddressInput(bad, []).kind).toBe('reject')
    }
  })
})

describe('webSearchUrl', () => {
  it('검색어를 다른 값과 섞이지 않게 넣는다', () => {
    const url = new URL(webSearchUrl(' 네이버 a&b=c #1 '))
    expect(url.origin + url.pathname).toBe('https://www.google.com/search')
    expect([...url.searchParams]).toEqual([['q', '네이버 a&b=c #1']])
    expect(url.hash).toBe('')
  })
})

describe('findDevCounterpart', () => {
  const prod = testSite('prod', 'https://ex.co.kr', { name: '웹', project: 'P', env: 'prod' })
  const dev = testSite('dev', 'https://dev.ex.co.kr', { name: '웹', project: 'P', env: 'dev' })
  const admin = testSite('admin', 'https://admin.ex.co.kr', {
    name: '관리자',
    project: 'P',
    env: 'dev',
    order: 1
  })
  const other = testSite('other', 'https://o.ex.co.kr', { name: '웹', project: 'Q', env: 'dev' })

  it('이름이 같은 개발 사이트가 하나면 one이다', () => {
    expect(findDevCounterpart('prod', [prod, admin, dev, other])).toEqual({
      kind: 'one',
      siteId: 'dev'
    })
  })

  it('이름이 같은 것이 없으면 개발 사이트를 order 순으로 돌려준다', () => {
    const renamed = { ...dev, name: '웹2' }
    expect(findDevCounterpart('prod', [prod, admin, renamed])).toEqual({
      kind: 'list',
      siteIds: ['dev', 'admin']
    })
  })

  it('개발 사이트가 없으면 none이다', () => {
    expect(findDevCounterpart('prod', [prod, other])).toEqual({ kind: 'none' })
  })

  it('개발 사이트에서는 운영 사이트를 같은 방식으로 찾는다', () => {
    expect(findProdCounterpart('dev', [prod, admin, dev, other])).toEqual({
      kind: 'one',
      siteId: 'prod'
    })
    expect(findProdCounterpart('prod', [prod, dev])).toEqual({ kind: 'none' })
  })

  it('프로젝트가 없거나 자신이 운영이 아니면 none이다', () => {
    const lone = { ...prod, project: null }
    expect(findDevCounterpart('prod', [lone, { ...dev, project: null }])).toEqual({ kind: 'none' })
    expect(findDevCounterpart('admin', [prod, admin, dev])).toEqual({ kind: 'none' })
    expect(findDevCounterpart('gone', [prod, dev])).toEqual({ kind: 'none' })
  })
})

describe('isOriginChange', () => {
  it('scheme, host, port가 바뀌면 true다', () => {
    expect(isOriginChange('https://ex.co.kr/aaa', 'https://ex.co.kr/bbb')).toBe(false)
    expect(isOriginChange('https://ex.co.kr', 'https://ex.co.kr:443/')).toBe(false)
    expect(isOriginChange('https://dev.ex.co.kr:3000', 'https://dev.ex.co.kr:3200')).toBe(true)
    expect(isOriginChange('https://ex.co.kr', 'http://ex.co.kr')).toBe(true)
  })

  it('해석할 수 없는 주소는 바뀐 것으로 본다', () => {
    expect(isOriginChange('https://ex.co.kr', 'ex')).toBe(true)
    expect(isOriginChange('file:///a', 'file:///a')).toBe(true)
  })
})

describe('jsessionid가 붙은 시작 주소', () => {
  const url = 'https://ex.co.kr/main;jsessionid=AB12'
  const root = testSite('root', 'https://ex.co.kr', { order: 1 })
  const registered = testSite('main', url, {
    scope: scopeOf({ url }),
    env: 'prod',
    order: 2
  })

  it('등록한 사이트가 자기 시작 주소와 일치한다', () => {
    const sites = [root, registered]
    expect(matchSite(url, sites)?.id).toBe('main')
    expect(canAutofill(url, 'main', sites)).toBe(true)
    expect(screenEnv(url, 'main', sites)).toBe('prod')
  })
})
