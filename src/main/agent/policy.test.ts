import { describe, expect, it } from 'vitest'
import { testSite } from '../../shared/test-site'
import { accessOf, allowKey, stricter } from './policy'

const dev = testSite('dev', 'https://ex.co.kr/dev', { env: 'dev' })
const prod = testSite('prod', 'https://ex.co.kr/prod', { env: 'prod' })
const wiki = testSite('wiki', 'https://wiki.ex.co.kr/', { env: 'common' })
const sites = [dev, prod, wiki]
const access = (url: string, creator: string | null = null, allowed: readonly string[] = []) =>
  accessOf(url, creator, sites, allowed)

describe('accessOf', () => {
  it('개발은 조작, 운영은 읽기만, 공통과 등록하지 않은 주소는 막는다', () => {
    expect(access('https://ex.co.kr/dev/list')).toBe('control')
    expect(access('https://ex.co.kr/prod/list')).toBe('read')
    expect(access('https://wiki.ex.co.kr/a')).toBe('none')
    expect(access('https://other.co.kr/')).toBe('none')
  })

  it('개발과 같은 서버라도 등록하지 않은 경로는 막는다', () => {
    expect(access('https://ex.co.kr/main')).toBe('none')
    expect(access('https://ex.co.kr/develop')).toBe('none')
  })

  it('서버가 다르게 읽을 수 있는 경로는 더 엄격한 쪽을 따른다', () => {
    expect(access('https://ex.co.kr/dev/..;/prod')).toBe('read')
    expect(access('https://ex.co.kr/dev/..;/main')).toBe('none')
  })

  it('빈 화면과 blob은 만든 화면의 주소로 판정한다', () => {
    for (const url of ['about:blank', 'about:srcdoc', 'blob:https://ex.co.kr/1-2']) {
      expect(access(url, 'https://ex.co.kr/dev/')).toBe(url.startsWith('blob') ? 'read' : 'control')
      expect(access(url, 'https://ex.co.kr/prod/')).toBe('read')
      expect(access(url)).toBe('none')
    }
    expect(access('data:text/html,hi', 'https://ex.co.kr/dev/')).toBe('none')
    expect(access('file:///C:/a.html', 'https://ex.co.kr/dev/')).toBe('none')
  })

  it('다른 서버가 만든 blob은 바깥 화면의 규칙을 따르지 않는다', () => {
    const only = testSite('d', 'https://dev.co.kr/', { env: 'dev' })
    const blob = (url: string) => accessOf(url, 'https://dev.co.kr/a', [only, prod], [])
    expect(blob('blob:https://dev.co.kr/1')).toBe('control')
    expect(blob('blob:https://ex.co.kr/1')).toBe('none')
    expect(blob('blob:null/1')).toBe('none')
  })

  it('사용자가 허용한 주소는 조작할 수 있다', () => {
    const allowed = ['https://sso.co.kr/login']
    expect(access('https://sso.co.kr/login/form', null, allowed)).toBe('control')
    expect(access('https://sso.co.kr/main', null, allowed)).toBe('none')
    expect(access('https://sso.co.kr/login/..;/main', null, allowed)).toBe('none')
  })

  it('운영과 같은 서버의 주소는 허용해도 읽기만 된다', () => {
    const http = testSite('p', 'https://erp.co.kr/app', { env: 'prod' })
    for (const url of ['https://erp.co.kr/login', 'http://erp.co.kr/login']) {
      expect(accessOf(url, null, [http], [url])).toBe('read')
    }
    expect(accessOf('https://erp.co.kr:9443/login', null, [http], ['https://erp.co.kr:9443/login'])).toBe('control')
  })

  it('운영과 공통은 허용 목록에 있어도 바뀌지 않는다', () => {
    const allowed = ['https://ex.co.kr/prod', 'https://wiki.ex.co.kr/', 'https://ex.co.kr/']
    expect(access('https://ex.co.kr/prod/a', null, allowed)).toBe('read')
    expect(access('https://wiki.ex.co.kr/a', null, allowed)).toBe('none')
  })

  it('http로 등록한 운영을 https로 열어도 운영이다', () => {
    const plain = testSite('p', 'http://old.co.kr/', { env: 'prod' })
    expect(accessOf('https://old.co.kr/a', null, [plain], ['https://old.co.kr/'])).toBe('read')
  })
})

describe('stricter', () => {
  it('더 엄격한 쪽을 고른다', () => {
    expect(stricter('control', 'read')).toBe('read')
    expect(stricter('none', 'read')).toBe('none')
    expect(stricter('control', 'control')).toBe('control')
  })
})

describe('allowKey', () => {
  it('origin과 첫 경로다', () => {
    expect(allowKey('https://sso.co.kr/auth/login?a=1')).toBe('https://sso.co.kr/auth')
    expect(allowKey('https://sso.co.kr/')).toBe('https://sso.co.kr/')
    expect(allowKey('about:blank')).toBeNull()
  })
})
