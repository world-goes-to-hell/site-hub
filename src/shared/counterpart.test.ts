import { describe, expect, it } from 'vitest'
import { counterpartDestination, counterpartUrl, isApproved } from './counterpart'
import { testSite } from './test-site'

const prod = testSite('prod', 'https://ex.co.kr/main', {
  scope: '/main',
  project: 'P',
  env: 'prod'
})
const dev = testSite('dev', 'https://dev.ex.co.kr/app', { scope: '/app', project: 'P', env: 'dev' })
const root = testSite('root', 'http://localhost:3000', { project: 'P', env: 'dev' })

describe('counterpartUrl', () => {
  it('구분 경로를 상대 사이트의 것으로 바꾸고 검색 값과 # 뒤는 남긴다', () => {
    expect(counterpartUrl('https://ex.co.kr/main/a/b?id=1#x', prod, dev)).toBe(
      'https://dev.ex.co.kr/app/a/b?id=1#x'
    )
    expect(counterpartUrl('https://dev.ex.co.kr/app/list/', dev, prod)).toBe(
      'https://ex.co.kr/main/list/'
    )
  })

  it('구분 경로가 /인 사이트와도 오간다', () => {
    expect(counterpartUrl('https://ex.co.kr/main/a', prod, root)).toBe('http://localhost:3000/a')
    expect(counterpartUrl('https://ex.co.kr/main', prod, root)).toBe('http://localhost:3000/')
    expect(counterpartUrl('http://localhost:3000/a?q=2', root, prod)).toBe(
      'https://ex.co.kr/main/a?q=2'
    )
  })

  it('경로에 붙은 세션 값은 옮기지 않는다', () => {
    expect(counterpartUrl('https://ex.co.kr/main/a.do;jsessionid=AB12?x=1', prod, dev)).toBe(
      'https://dev.ex.co.kr/app/a.do?x=1'
    )
  })

  it('http로 등록한 사이트가 https로 넘어간 화면도 옮긴다', () => {
    const plain = { ...prod, url: 'http://ex.co.kr/main' }
    expect(counterpartUrl('https://ex.co.kr/main/a', plain, dev)).toBe(
      'https://dev.ex.co.kr/app/a'
    )
  })

  it('서버가 다르게 읽을 수 있는 경로는 옮기지 않는다', () => {
    expect(counterpartUrl('https://ex.co.kr/main/..;/manager/html', prod, dev)).toBeNull()
    expect(counterpartUrl('https://ex.co.kr/main/a/..;x=1/..;/admin', prod, dev)).toBeNull()
    expect(counterpartUrl('https://ex.co.kr/main/..%2fmanager', prod, dev)).toBeNull()
  })

  it('구분 경로를 다르게 적은 주소도 같은 자리에서 바꾼다', () => {
    expect(counterpartUrl('https://ex.co.kr/%6dain/list', prod, dev)).toBe(
      'https://dev.ex.co.kr/app/list'
    )
  })

  it('로그인 값이 든 검색 값과 # 뒤는 다른 서버로 가져가지 않는다', () => {
    expect(
      counterpartUrl('https://ex.co.kr/main/a?id=1&access_token=xyz&SAMLResponse=p&q=%EA%B0%80', prod, dev)
    ).toBe('https://dev.ex.co.kr/app/a?id=1&q=%EA%B0%80')
    expect(counterpartUrl('https://ex.co.kr/main/a?token=1#access_token=x', prod, dev)).toBe(
      'https://dev.ex.co.kr/app/a'
    )
  })

  it('이름에 비밀을 뜻하는 말이 든 검색 값도 가져가지 않는다', () => {
    const from = prod
    const to = dev
    const names = ['accessToken', 'authToken', 'userPw', 'user_pw', 'j_password', 'JSESSIONID']
    for (const name of names) {
      expect(counterpartUrl(`https://ex.co.kr/main/a?no=1&${name}=abc`, from, to)).toBe(
        'https://dev.ex.co.kr/app/a?no=1'
      )
      expect(counterpartUrl(`https://ex.co.kr/main/a#/x?${name}=abc`, from, to)).toBe(
        'https://dev.ex.co.kr/app/a'
      )
    }
    expect(counterpartUrl('https://ex.co.kr/main/a?powerNo=1&pwd2x=', from, to)).toBe(
      'https://dev.ex.co.kr/app/a?powerNo=1'
    )
  })

  it('지금 사이트의 주소나 구분 경로 밖이면 null이다', () => {
    expect(counterpartUrl('https://sso.ex.co.kr/main/a', prod, dev)).toBeNull()
    expect(counterpartUrl('https://ex.co.kr/other', prod, dev)).toBeNull()
    expect(counterpartUrl('https://ex.co.kr/mainx', prod, dev)).toBeNull()
    expect(counterpartUrl('about:blank', prod, dev)).toBeNull()
  })

  it('// 로 시작하는 경로가 다른 서버가 되지 않는다', () => {
    expect(counterpartUrl('https://ex.co.kr/main//evil.example/a', prod, root)).toBe(
      'http://localhost:3000//evil.example/a'
    )
  })
})

describe('counterpartDestination', () => {
  const sites = [prod, dev]
  const tab = (siteId: string | null, url: string) => ({ siteId, url, screenEnv: 'common' as const })

  it('보던 화면의 상대 주소를 돌려준다', () => {
    const shown = tab('prod', 'https://ex.co.kr/main/a?id=1')
    expect(counterpartDestination(shown, 'dev', sites, [shown])).toEqual({
      siteId: 'dev',
      url: 'https://dev.ex.co.kr/app/a?id=1'
    })
  })

  it('개발에서 운영으로도 간다', () => {
    const shown = tab('dev', 'https://dev.ex.co.kr/app/a')
    expect(counterpartDestination(shown, 'prod', sites, [shown])).toEqual({
      siteId: 'prod',
      url: 'https://ex.co.kr/main/a'
    })
  })

  it('개발 탭에서 운영 주소로 간 화면은 운영 화면으로 본다', () => {
    const shown = tab('dev', 'https://ex.co.kr/main/a')
    expect(counterpartDestination(shown, 'dev', sites, [shown])).toEqual({
      siteId: 'dev',
      url: 'https://dev.ex.co.kr/app/a'
    })
  })

  it('상대 탭이 이미 그 화면이면 다시 불러오지 않는다', () => {
    const shown = tab('prod', 'https://ex.co.kr/main/a')
    const open = tab('dev', 'https://dev.ex.co.kr/app/a')
    expect(counterpartDestination(shown, 'dev', sites, [shown, open])).toEqual({ siteId: 'dev' })
    const moved = { ...open, fromPopup: true }
    expect(counterpartDestination(shown, 'dev', sites, [shown, moved])).toEqual({
      siteId: 'dev',
      url: 'https://dev.ex.co.kr/app/a'
    })
  })

  it('세션 값만 다른 상대 탭은 같은 화면이라 다시 불러오지 않는다', () => {
    const shown = tab('prod', 'https://ex.co.kr/main/a?no=1')
    const open = tab('dev', 'https://dev.ex.co.kr/app/a;jsessionid=AB?no=1')
    expect(counterpartDestination(shown, 'dev', sites, [shown, open])).toEqual({ siteId: 'dev' })
  })

  it('옮길 수 없는 주소면 주소 없이 사이트만 연다', () => {
    const shown = tab('prod', 'https://sso.ex.co.kr/login')
    expect(counterpartDestination(shown, 'dev', sites, [shown])).toEqual({ siteId: 'dev' })
  })

  it('옮길 수 없고 개발 탭이 운영 화면에 가 있으면 개발의 첫 화면을 연다', () => {
    const shown = tab('prod', 'https://sso.ex.co.kr/login')
    const strayed = { siteId: 'dev', url: 'https://ex.co.kr/main', screenEnv: 'prod' as const }
    expect(counterpartDestination(shown, 'dev', sites, [shown, strayed])).toEqual({
      siteId: 'dev',
      url: dev.url
    })
  })

  it('새 창에서 옮겨 온 탭은 개발 탭이 운영에 가 있는 것으로 치지 않는다', () => {
    const shown = tab('prod', 'https://sso.ex.co.kr/login')
    const moved = { siteId: 'dev', url: prod.url, screenEnv: 'prod' as const, fromPopup: true }
    expect(counterpartDestination(shown, 'dev', sites, [shown, moved])).toEqual({ siteId: 'dev' })
  })

  it('다른 구분 경로의 화면은 짝이 아닌 사이트로 옮기지 않는다', () => {
    const named = { ...prod, name: '홈' }
    const devHome = { ...dev, name: '홈' }
    const admin = testSite('admin', 'https://ex.co.kr/admin', { name: '관리', project: 'P', env: 'prod' })
    const devAdmin = testSite('dev-admin', 'https://dev.ex.co.kr/admin', { name: '관리', project: 'P', env: 'dev' })
    const all = [named, devHome, admin, devAdmin]
    const shown = tab('dev', 'https://dev.ex.co.kr/admin/user/delete?id=3')
    expect(counterpartDestination(shown, 'prod', all, [shown])).toEqual({ siteId: 'prod' })
    expect(counterpartDestination(shown, 'admin', all, [shown])).toEqual({
      siteId: 'admin',
      url: 'https://ex.co.kr/admin/user/delete?id=3'
    })
  })

  it('다른 프로젝트의 화면에 가 있으면 주소 없이 사이트만 연다', () => {
    const other = testSite('other', 'https://o.ex.co.kr', { project: 'Q', env: 'prod' })
    const shown = tab('prod', 'https://o.ex.co.kr/a')
    expect(counterpartDestination(shown, 'dev', [...sites, other], [shown])).toEqual({ siteId: 'dev' })
  })

  it('같은 프로젝트의 반대 환경이 아니면 null이다', () => {
    const other = testSite('other', 'https://o.ex.co.kr', { project: 'Q', env: 'dev' })
    const lone = testSite('lone', 'https://l.ex.co.kr', { env: 'prod' })
    const all = [...sites, other, lone]
    const shown = tab('prod', 'https://ex.co.kr/main')
    expect(counterpartDestination(shown, 'other', all, [shown])).toBeNull()
    expect(counterpartDestination(shown, 'prod', all, [shown])).toBeNull()
    expect(counterpartDestination(shown, 'gone', all, [shown])).toBeNull()
    expect(counterpartDestination(tab('lone', lone.url), 'dev', all, [])).toBeNull()
    expect(counterpartDestination(tab(null, 'https://x.example'), 'dev', all, [])).toBeNull()
  })
})

describe('isApproved', () => {
  const url = 'https://ex.co.kr/main/a'

  it('운영의 주소는 확인받은 것만 연다', () => {
    expect(isApproved(url, 'prod', undefined)).toBe(false)
    expect(isApproved(url, 'prod', `${url}b`)).toBe(false)
    expect(isApproved(url, 'prod', url)).toBe(true)
  })

  it('개발은 확인 없이 열되, 확인받은 주소가 있으면 같아야 한다', () => {
    expect(isApproved(url, 'dev', undefined)).toBe(true)
    expect(isApproved(url, 'dev', `${url}b`)).toBe(false)
  })

  it('주소 없이 사이트만 여는 것은 언제나 된다', () => {
    expect(isApproved(undefined, 'prod', undefined)).toBe(true)
    expect(isApproved(undefined, 'prod', url)).toBe(true)
  })
})

it('다른 계정으로 연 탭은 상대 환경의 원래 탭으로 보지 않는다', () => {
  const site = testSite('a', 'https://ex.co.kr/main', { env: 'prod', project: 'ATLAS', name: 'ERP' })
  const other = testSite('b', 'https://dev.ex.co.kr/main', { env: 'dev', project: 'ATLAS', name: 'ERP' })
  const shown = { siteId: 'a', url: 'https://ex.co.kr/main/list', screenEnv: 'prod' as const }
  const extra = { siteId: 'b', url: 'https://dev.ex.co.kr/main/list', screenEnv: 'dev' as const, account: '김' }
  expect(counterpartDestination(shown, 'b', [site, other], [shown, extra])).toEqual({
    siteId: 'b',
    url: 'https://dev.ex.co.kr/main/list'
  })
})
