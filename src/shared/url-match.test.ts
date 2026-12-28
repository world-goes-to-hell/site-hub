import { describe, expect, it } from 'vitest'
import { testSite } from './test-site'
import { canAutofill, defaultScope, matchSite, screenEnv } from './url-match'

const a = testSite('a', 'https://ex.co.kr/aaa', { env: 'dev', order: 1 })
const aCopy = testSite('aCopy', 'https://ex.co.kr/aaa', { env: 'dev', order: 2 })
const root = testSite('root', 'https://ex.co.kr', { order: 3 })
const p3000 = testSite('p3000', 'https://dev.ex.co.kr:3000', { env: 'dev', order: 4 })
const p3200 = testSite('p3200', 'https://dev.ex.co.kr:3200', { env: 'prod', order: 5 })
const portal = testSite('portal', 'https://m.ex.co.kr/main', { order: 6 })
const legacy = testSite('legacy', 'https://m.ex.co.kr/old/area/list/x.do', {
  scope: '/old',
  order: 7
})

describe('defaultScope', () => {
  it('첫 경로를 쓴다', () => {
    expect(defaultScope('https://m.ex.co.kr/main')).toBe('/main')
    expect(defaultScope('https://m.ex.co.kr/old/area/list/x.do')).toBe('/old')
  })

  it("경로가 없거나 '.'을 포함하면 '/'다", () => {
    expect(defaultScope('https://m.ex.co.kr/sample.v2.act')).toBe('/')
    expect(defaultScope('https://m.ex.co.kr/#/login')).toBe('/')
    expect(defaultScope('https://m.ex.co.kr/a%2Eact')).toBe('/')
  })

  it("해석할 수 없는 주소와 경로 구분 문자가 인코딩된 첫 경로는 '/'다", () => {
    expect(defaultScope('not a url')).toBe('/')
    expect(defaultScope('https://m.ex.co.kr/a%2Fb/c')).toBe('/')
  })

  it('경로 매개변수는 떼고 쓴다', () => {
    expect(defaultScope('https://m.ex.co.kr/main;jsessionid=AB12')).toBe('/main')
  })
})

describe('matchSite', () => {
  it('구분 경로가 가장 긴 사이트를 고른다', () => {
    expect(matchSite('https://ex.co.kr/aaa/login', [root, a])?.id).toBe('a')
    expect(matchSite('https://ex.co.kr/bbb', [root, a])?.id).toBe('root')
  })

  it("경로는 '/' 단위로 비교한다", () => {
    expect(matchSite('https://ex.co.kr/aaab', [a])).toBeNull()
  })

  it('기본 port와 끝의 /는 무시하고 scheme은 구분한다', () => {
    expect(matchSite('https://ex.co.kr:443/aaa/', [a])?.id).toBe('a')
    expect(matchSite('http://ex.co.kr/aaa', [a])).toBeNull()
  })

  it('길이가 같으면 현재 사이트, 그다음 order 순이다', () => {
    expect(matchSite(a.url, [a, aCopy], 'aCopy')?.id).toBe('aCopy')
    expect(matchSite(a.url, [a, aCopy])?.id).toBe('a')
    expect(matchSite(a.url, [aCopy, a])?.id).toBe('a')
  })

  it("'..'를 해석한 뒤의 경로로 비교한다", () => {
    expect(matchSite('https://ex.co.kr/aaa/../bbb', [a])).toBeNull()
    expect(matchSite('https://ex.co.kr/aaa/%2e%2e/bbb', [a])).toBeNull()
  })

  it('인코딩할 필요가 없는 문자의 %XX는 같은 문자로 본다', () => {
    expect(matchSite('https://ex.co.kr/%61aa/x', [root, a])?.id).toBe('a')
  })

  it('한글 구분 경로는 인코딩 여부와 상관없이 일치한다', () => {
    const korean = testSite('k', 'https://ex.co.kr', { scope: '/자료' })
    expect(matchSite('https://ex.co.kr/%ec%9e%90%eb%a3%8c/x', [korean])?.id).toBe('k')
  })

  it('http(s)가 아닌 주소는 일치하지 않는다', () => {
    expect(matchSite('blob:https://ex.co.kr/aaa', [root])).toBeNull()
    expect(matchSite('about:blank', [root])).toBeNull()
    expect(matchSite('not a url', [root])).toBeNull()
  })

  it('입력 배열의 순서를 바꾸지 않는다', () => {
    const sites = [root, a]
    matchSite('https://ex.co.kr/aaa', sites)
    expect(sites).toEqual([root, a])
  })
})

describe('canAutofill', () => {
  it('같은 origin이고 다른 항목이 차지하지 않으면 입력한다', () => {
    expect(canAutofill('https://ex.co.kr/login', 'root', [root])).toBe(true)
    expect(canAutofill('https://ex.co.kr/login', 'a', [a])).toBe(true)
    expect(canAutofill(a.url, 'aCopy', [a, aCopy])).toBe(true)
  })

  it('다른 항목의 경로이거나 다른 origin이면 입력하지 않는다', () => {
    expect(canAutofill('https://ex.co.kr/login', 'a', [a, root])).toBe(false)
    expect(canAutofill('https://ex.co.kr/aaa/x', 'root', [root, a])).toBe(false)
    expect(canAutofill('https://dev.ex.co.kr:3200/', 'p3000', [p3000, p3200])).toBe(false)
    expect(canAutofill('https://evil.example/login', 'a', [a])).toBe(false)
    expect(canAutofill('http://ex.co.kr/aaa', 'a', [a])).toBe(false)
  })

  it('http로 등록한 사이트가 같은 호스트의 https로 넘어가면 입력한다', () => {
    const plain = testSite('plain', 'http://ex.co.kr/login')
    expect(canAutofill('https://ex.co.kr/login', 'plain', [plain])).toBe(true)
    expect(canAutofill('https://ex.co.kr/aaa/login', 'plain', [plain, a])).toBe(false)
    expect(canAutofill('https://ex.co.kr:8443/login', 'plain', [plain])).toBe(false)
    expect(canAutofill('https://m.ex.co.kr/login', 'plain', [plain])).toBe(false)
    const port = testSite('port', 'http://ex.co.kr:8080/')
    expect(canAutofill('https://ex.co.kr/login', 'port', [port])).toBe(false)
  })

  it('없는 사이트나 http(s)가 아닌 주소에는 입력하지 않는다', () => {
    expect(canAutofill('https://ex.co.kr/aaa', 'gone', [a])).toBe(false)
    expect(canAutofill('about:blank', 'a', [a])).toBe(false)
    expect(canAutofill('blob:https://ex.co.kr/x', 'a', [a])).toBe(false)
    expect(canAutofill('', 'a', [a])).toBe(false)
  })

  it('구분 경로 밖의 로그인 화면은 구분 경로를 가진 사이트만 입력한다', () => {
    const legacyLogin = 'https://m.ex.co.kr/old/user/signin.do'
    expect(canAutofill(legacyLogin, 'portal', [portal, legacy])).toBe(false)
    expect(canAutofill(legacyLogin, 'legacy', [portal, legacy])).toBe(true)
    expect(canAutofill('https://m.ex.co.kr/main/login', 'portal', [portal, legacy])).toBe(true)
  })

  it.each([
    'https://ex.co.kr/aaa%2Flogin',
    'https://ex.co.kr/x/..%2Faaa/login',
    'https://ex.co.kr/x%5C..%5Caaa/login',
    'https://ex.co.kr//aaa/login',
    'https://ex.co.kr/aaa;v=1/login',
    'https://ex.co.kr/x/..;/aaa/login',
    'https://ex.co.kr/AAA/login'
  ])('서버가 /aaa로 읽을 수 있는 %s에는 루트의 계정을 넣지 않는다', (url) => {
    expect(canAutofill(url, 'root', [root, a])).toBe(false)
  })

  it.each([
    'https://ex.co.kr/aaa/..%2Fbbb/login',
    'https://ex.co.kr/aaa/..%5Cbbb/login',
    'https://ex.co.kr/aaa/..;/bbb/login',
    'https://ex.co.kr/aaa/%2E%2E%2Fbbb/login'
  ])('서버가 /aaa 밖으로 읽을 수 있는 %s에는 /aaa의 계정을 넣지 않는다', (url) => {
    const b = testSite('b', 'https://ex.co.kr/bbb', { order: 9 })
    expect(canAutofill(url, 'a', [a, b])).toBe(false)
  })

  it('로그인 주소에 붙는 jsessionid는 입력을 막지 않는다', () => {
    const url = 'https://ex.co.kr/aaa/login.do;jsessionid=AB12?next=%2Fx'
    expect(canAutofill(url, 'a', [root, a])).toBe(true)
  })

  it('해석할 수 없는 %XX가 있어도 오류 없이 판정한다', () => {
    expect(canAutofill('https://ex.co.kr/aaa/%C7%D1%ZZ', 'a', [root, a])).toBe(true)
  })
})

describe('screenEnv', () => {
  it('현재 주소가 속한 사이트의 환경이다', () => {
    expect(screenEnv(p3200.url, 'p3000', [p3000, p3200])).toBe('prod')
    expect(screenEnv(p3000.url, null, [p3000])).toBe('dev')
  })

  it('일치하는 사이트가 없으면 운영 탭은 운영, 개발 탭은 같은 origin에서만 개발이다', () => {
    expect(screenEnv('https://other.ex/x', 'p3200', [p3200])).toBe('prod')
    expect(screenEnv('https://ex.co.kr/login', 'a', [a])).toBe('dev')
    expect(screenEnv('https://other.ex/x', 'a', [a])).toBe('common')
    expect(screenEnv('https://ex.co.kr:8443/aaa', 'a', [a])).toBe('common')
  })

  it("임시 탭이나 없는 사이트는 'common'이다", () => {
    expect(screenEnv('https://other.ex/x', null, [p3200])).toBe('common')
    expect(screenEnv('https://other.ex/x', 'gone', [p3200])).toBe('common')
  })
})

describe('screenEnv: 한 origin에 개발과 운영이 경로로 나뉜 경우', () => {
  const devPath = testSite('devPath', 'https://s.ex.co.kr/dev', { env: 'dev', order: 1 })
  const prodPath = testSite('prodPath', 'https://s.ex.co.kr/main', { env: 'prod', order: 2 })
  const commonRoot = testSite('commonRoot', 'https://s.ex.co.kr', { order: 3 })
  const variants = [
    'https://s.ex.co.kr/main;jsessionid=1',
    'https://s.ex.co.kr//main',
    'https://s.ex.co.kr/MAIN/x',
    'https://s.ex.co.kr/main%2Fx',
    'https://s.ex.co.kr/dev/..;/main'
  ]

  it.each(variants)('개발 탭에서 %s는 운영이다', (url) => {
    expect(screenEnv(url, 'devPath', [devPath, prodPath])).toBe('prod')
    expect(screenEnv(url, 'devPath', [devPath, prodPath, commonRoot])).toBe('prod')
  })

  it('더 긴 구분 경로가 개발이면 루트가 운영이어도 개발이다', () => {
    const prodRoot = { ...commonRoot, env: 'prod' as const }
    expect(screenEnv('https://s.ex.co.kr/dev/x', 'devPath', [devPath, prodRoot])).toBe('dev')
  })
})

describe('운영 사이트 안의 경로를 공통으로 등록한 경우', () => {
  const erp = testSite('erp', 'https://erp.ex.co.kr', { env: 'prod', order: 1 })
  const orders = testSite('orders', 'https://erp.ex.co.kr/orders', { order: 2 })
  const devOrders = { ...orders, id: 'devOrders', env: 'dev' as const }

  it.each(['orders', 'orders/list', 'ORDERS/list', 'x/..%2Forders'])('/%s도 운영이다', (path) => {
    for (const tab of ['erp', 'orders', null]) {
      expect(screenEnv(`https://erp.ex.co.kr/${path}`, tab, [erp, orders])).toBe('prod')
    }
  })

  it('서버가 운영 경로로 읽을 수 있으면 운영이다', () => {
    const main = { ...erp, scope: '/main' }
    const nested = testSite('nested', 'https://erp.ex.co.kr/main/sub')
    expect(screenEnv('https://erp.ex.co.kr/MAIN/sub', 'nested', [main, nested])).toBe('prod')
  })

  it('운영 경로 밖이거나 origin이 다르면 공통이다', () => {
    const main = { ...erp, scope: '/main' }
    expect(screenEnv('https://erp.ex.co.kr/orders', 'orders', [main, orders])).toBe('common')
    expect(screenEnv(portal.url, 'portal', [erp, portal])).toBe('common')
  })

  it('더 긴 경로가 개발이면 개발이다', () => {
    expect(screenEnv(orders.url, 'erp', [erp, devOrders])).toBe('dev')
  })

  it('계정은 그 경로를 가진 항목의 것만 입력한다', () => {
    const login = 'https://erp.ex.co.kr/orders/login'
    expect(canAutofill(login, 'orders', [erp, orders])).toBe(true)
    expect(canAutofill(login, 'erp', [erp, orders])).toBe(false)
    expect(canAutofill('https://erp.ex.co.kr/login', 'erp', [erp, orders])).toBe(true)
  })
})

describe('matchSite: 경로 매개변수', () => {
  it(';jsessionid는 무시하고 비교한다', () => {
    expect(matchSite('https://ex.co.kr/aaa;jsessionid=AB12', [root, a])?.id).toBe('a')
    expect(matchSite('https://ex.co.kr/aaa;v=1/login', [root, a])?.id).toBe('a')
  })
})
