import { expect, test } from 'vitest'
import { testSite } from '../../shared/test-site'
import { isSameOrganization } from './same-site'

const same = (target: string, ...registered: string[]): boolean =>
  isSameOrganization(
    new URL(target),
    registered.map((url, index) => testSite(`s${index}`, url))
  )

test.each([
  ['https://wiki.example.com/', 'https://app.example.com/'],
  ['https://example.com/', 'https://app.example.com/'],
  ['http://a.b.example.com:8080/', 'https://example.com/'],
  ['https://auth.example.co.kr/', 'https://gw.example.co.kr/main'],
  ['https://www.example.go.kr/', 'https://example.go.kr/'],
  ['https://WIKI.Example.com/', 'https://app.example.com/'],
  ['https://wiki.example.com./', 'https://app.example.com/']
])('%s는 %s와 같은 조직이다', (target, registered) => {
  expect(same(target, registered)).toBe(true)
})

test.each([
  ['이름 끝만 같은 도메인', 'https://evilexample.com/', 'https://example.com/'],
  ['다른 도메인 앞에 붙인 이름', 'https://example.com.attacker.net/', 'https://example.com/'],
  ['co.kr만 같은 주소', 'https://other.co.kr/', 'https://example.co.kr/'],
  ['co.kr 자체', 'https://co.kr/', 'https://example.co.kr/'],
  ['여러 사람이 나눠 쓰는 호스트', 'https://someone.github.io/', 'https://team.github.io/'],
  ['이름을 나눠 주는 국내 도메인', 'https://a.es.kr/', 'https://b.es.kr/'],
  ['지역 도메인', 'https://a.seoul.kr/', 'https://b.seoul.kr/'],
  ['고객마다 이름을 주는 서비스', 'https://a.sharepoint.com/', 'https://b.sharepoint.com/'],
  ['끝 두 자리가 같은 IP', 'http://10.1.2.3/', 'http://10.9.2.3/'],
  ['포트가 다른 같은 IP', 'http://127.0.0.1:81/', 'http://127.0.0.1:80/'],
  ['IPv6', 'http://[::1]:81/', 'http://[::1]/'],
  ['점이 없는 호스트', 'http://intra:81/', 'http://intra/']
])('%s는 같은 조직이 아니다', (_name, target, registered) => {
  expect(same(target, registered)).toBe(false)
})

test('등록한 사이트 중 하나만 맞아도 되고, 없으면 거짓이다', () => {
  expect(same('https://wiki.example.com/', 'https://other.net/', 'https://example.com/')).toBe(true)
  expect(same('https://wiki.example.com/')).toBe(false)
})
