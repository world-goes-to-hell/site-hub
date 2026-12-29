import { expect, test } from 'vitest'
import { testSite } from './test-site'
import { webAccountId, webAccountSite, webOriginOf } from './web-account'

const SITES = [testSite('a', 'https://app.example.com/main')]

test('등록하지 않은 웹 주소는 origin으로 나눈다', () => {
  expect(webAccountId('https://login.example.net/a?b#c', SITES)).toBe('web:https://login.example.net')
  expect(webAccountId('http://127.0.0.1:8080/x', SITES)).toBe('web:http://127.0.0.1:8080')
})

test.each(['https://app.example.com/other', 'about:blank', 'file:///C:/x', ''])(
  '등록한 사이트의 origin이거나 웹 주소가 아니면 없다: %s',
  (url) => {
    expect(webAccountId(url, SITES)).toBeNull()
  }
)

test.each(['a', 'web:', 'web:about:blank', 'web:https://x.example.net/path', 'web:https://X.example.net'])(
  '형식이 다른 id는 origin이 아니다: %s',
  (id) => {
    expect(webOriginOf(id)).toBeNull()
    expect(webAccountSite(id)).toBeNull()
  }
)

test('화면에는 주소를 이름으로 보여 준다', () => {
  expect(webAccountSite('web:https://login.example.net')).toMatchObject({
    name: 'login.example.net',
    url: 'https://login.example.net'
  })
})
