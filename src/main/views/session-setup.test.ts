import type { Session, WebContents } from 'electron'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { testSite } from '../../shared/test-site'
import type { Site } from '../../shared/types'
import {
  createSessionGuard,
  decideCertificate,
  isPermissionAllowed,
  type CertificateQuestion,
  type MediaQuestion,
  type SessionGuard
} from './session-setup'

const ORIGIN = 'https://dev.example.com'
const DEV = testSite('d', `${ORIGIN}/main`, { env: 'dev', notify: true })
const PROD = testSite('p', `${ORIGIN}/prod`, { env: 'prod' })
const SITES = [DEV, PROD]

describe('isPermissionAllowed', () => {
  test.each([
    ['notifications', ORIGIN, DEV, 'allow'],
    ['notifications', `${ORIGIN}/`, DEV, 'allow'],
    ['notifications', 'https://ads.example.net', DEV, 'deny'],
    ['notifications', ORIGIN, PROD, 'deny'],
    ['notifications', ORIGIN, null, 'deny'],
    ['media', ORIGIN, PROD, 'ask'],
    ['media', `${ORIGIN}:8443`, DEV, 'deny'],
    ['media', '', DEV, 'deny'],
    ['media', ORIGIN, null, 'deny'],
    ['display-capture', ORIGIN, DEV, 'deny'],
    ['clipboard-sanitized-write', ORIGIN, null, 'allow'],
    ['fullscreen', 'https://video.example.net', DEV, 'allow'],
    ['openExternal', ORIGIN, DEV, 'deny'],
    ['geolocation', ORIGIN, DEV, 'deny'],
    ['clipboard-read', ORIGIN, DEV, 'deny'],
    ['unknown', ORIGIN, DEV, 'deny']
  ] as const)('%s, %s -> %#', (permission, origin, site, expected) => {
    expect(isPermissionAllowed(permission, origin, site)).toBe(expected)
  })
})

const OTHER = 'https://dev2.example.com'
/** 운영 사이트와 origin을 함께 쓰지 않는 개발 사이트들과, 다른 origin의 운영 사이트. */
const CERT_DEV = testSite('d', `${ORIGIN}/main`, { env: 'dev' })
const CERT_DEV2 = testSite('d2', `${OTHER}/main`, { env: 'dev' })
const CERT_PROD = testSite('p', 'https://www.example.com/main', { env: 'prod' })
const CERT_SITES = [CERT_DEV, CERT_DEV2, CERT_PROD]
const BAD = {
  url: `${ORIGIN}/main/x`,
  pageUrl: `${ORIGIN}/main`,
  fingerprint: 'sha256/AA',
  isMainFrame: true
}

describe('decideCertificate', () => {
  const none: ReadonlySet<string> = new Set()
  const keyOf = (): string => {
    const decided = decideCertificate(BAD, 'd', CERT_SITES, none)
    if (decided.kind !== 'ask') throw new Error(decided.kind)
    return decided.key
  }

  test('개발 사이트의 화면이면 묻는다', () => {
    expect(decideCertificate(BAD, 'd', CERT_SITES, none)).toMatchObject({ kind: 'ask', site: CERT_DEV })
  })

  test('구분 경로 밖이라도 같은 origin이면 현재 사이트로 본다', () => {
    const login = { ...BAD, url: `${ORIGIN}/login` }
    expect(decideCertificate(login, 'd', CERT_SITES, none)).toMatchObject({ kind: 'ask', site: CERT_DEV })
  })

  test('운영 사이트와 origin이 같으면 개발 경로라도, 앞서 승인했어도 차단한다', () => {
    const shared = [...CERT_SITES, testSite('p2', `${ORIGIN}/prod`, { env: 'prod' })]
    for (const approved of [none, new Set([keyOf()])]) {
      for (const path of ['/main/x', '/prod/x', '/login']) {
        const request = { ...BAD, url: `${ORIGIN}${path}` }
        expect(decideCertificate(request, 'd', shared, approved)).toEqual({ kind: 'block' })
      }
    }
  })

  test.each([
    ['운영 사이트', { ...BAD, url: CERT_PROD.url }, 'p'],
    ['등록하지 않은 주소', { ...BAD, url: 'https://other.example.com/' }, 'd'],
    ['임시 탭의 등록하지 않은 주소', { ...BAD, url: `${ORIGIN}/login` }, null],
    ['승인하지 않은 화면 안의 요청', { ...BAD, isMainFrame: false }, 'd']
  ])('%s이면 차단한다', (_name, request, siteId) => {
    expect(decideCertificate(request, siteId, CERT_SITES, none)).toEqual({ kind: 'block' })
  })

  test('승인한 사이트, origin, 인증서가 모두 같을 때만 다시 묻지 않는다', () => {
    const approved = new Set([keyOf()])
    const kind = (change: Partial<typeof BAD>, siteId = 'd', sites: Site[] = CERT_SITES): string =>
      decideCertificate({ ...BAD, ...change }, siteId, sites, approved).kind
    expect(kind({})).toBe('trust')
    expect(kind({ fingerprint: 'sha256/BB' })).toBe('ask')
    expect(kind({}, 'x', [{ ...CERT_DEV, id: 'x' }])).toBe('ask')
    expect(kind({ url: `${ORIGIN}:444/` }, 'd', [{ ...CERT_DEV, url: `${ORIGIN}:444/` }])).toBe('ask')
    expect(kind({}, 'd', [{ ...CERT_DEV, env: 'common' }])).toBe('block')
  })

  test('화면 안의 요청은 개발 화면이 보낸 것만 승인을 따른다', () => {
    const approved = new Set([keyOf()])
    const kind = (pageUrl: string, siteId: string | null): string =>
      decideCertificate({ ...BAD, pageUrl, isMainFrame: false }, siteId, CERT_SITES, approved).kind
    expect(kind(`${ORIGIN}/main`, 'd')).toBe('trust')
    expect(kind(`${ORIGIN}/login`, 'd')).toBe('trust')
    // 개발 탭이 다른 개발 사이트로 이동한 경우.
    expect(kind(CERT_DEV2.url, 'd')).toBe('trust')
    expect(kind(`${ORIGIN}/main`, 'd2')).toBe('trust')
    expect(kind(CERT_PROD.url, 'd')).toBe('block')
    expect(kind(CERT_PROD.url, 'p')).toBe('block')
    expect(kind('https://unknown.example.com/', 'p')).toBe('block')
    expect(kind(`${ORIGIN}/main`, null)).toBe('block')
  })
})

const confirmMedia = vi.fn<(question: MediaQuestion) => Promise<boolean>>()
const confirmCertificate = vi.fn<(question: CertificateQuestion) => Promise<boolean>>()
const closeAllConnections = vi.fn<() => Promise<void>>()
const CONTENTS = { session: { closeAllConnections } } as unknown as WebContents

let sites: Site[]
let guard: SessionGuard

beforeEach(() => {
  vi.resetAllMocks()
  closeAllConnections.mockResolvedValue()
  sites = [...SITES]
  guard = createSessionGuard({ sites: () => sites, confirmMedia, confirmCertificate })
})

type RequestHandler = NonNullable<Parameters<Session['setPermissionRequestHandler']>[0]>
type CheckHandler = NonNullable<Parameters<Session['setPermissionCheckHandler']>[0]>

function protect(siteId: string | null, quiet?: boolean) {
  let onRequest: RequestHandler | null = null
  let onCheck: CheckHandler | null = null
  const target = {
    setPermissionRequestHandler: (handler: RequestHandler) => (onRequest = handler),
    setPermissionCheckHandler: (handler: CheckHandler) => (onCheck = handler)
  }
  guard.protect(target as unknown as Session, siteId, quiet)
  return {
    request: (permission: string, details: object): Promise<boolean> =>
      new Promise((resolve) =>
        onRequest!(CONTENTS, permission as 'media', resolve, {
          isMainFrame: true,
          requestingUrl: `${ORIGIN}/main`,
          ...details
        })
      ),
    check: (permission: string, origin: string): boolean =>
      onCheck!(CONTENTS, permission as 'media', origin, { isMainFrame: true })
  }
}

describe('권한 요청', () => {
  test('묻지 않는 권한은 바로 답한다', async () => {
    const { request, check } = protect('d')
    expect(await request('notifications', {})).toBe(true)
    expect(check('notifications', `${ORIGIN}/`)).toBe(true)
    expect(await request('openExternal', { externalURL: 'kakaotalk://x' })).toBe(false)
    expect(check('openExternal', ORIGIN)).toBe(false)
    sites = [{ ...DEV, notify: false }]
    expect(check('notifications', ORIGIN)).toBe(false)
    expect(confirmMedia).not.toHaveBeenCalled()
  })

  test('카메라와 마이크는 사이트와 origin을 보여 주고 묻는다', async () => {
    confirmMedia.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    const { request, check } = protect('d')
    const details = { mediaTypes: ['video'], securityOrigin: `${ORIGIN}/` }
    expect(await request('media', details)).toBe(true)
    expect(confirmMedia.mock.calls[0][0]).toEqual({ site: DEV, origin: ORIGIN, kinds: ['video'] })
    expect(await request('media', details)).toBe(false)
    expect(check('media', ORIGIN)).toBe(false)
  })

  test('임시 탭과 다른 origin에는 묻지도 않는다', async () => {
    expect(await protect(null).request('media', {})).toBe(false)
    const other = { requestingUrl: 'https://ads.example.net/' }
    expect(await protect('d').request('media', other)).toBe(false)
    expect(confirmMedia).not.toHaveBeenCalled()
  })

  test('묻는 동안 사이트가 지워지거나 창을 띄우지 못하면 거부한다', async () => {
    confirmMedia.mockImplementationOnce(async () => {
      sites = []
      return true
    })
    expect(await protect('d').request('media', {})).toBe(false)
    sites = [...SITES]
    confirmMedia.mockRejectedValueOnce(new Error('창이 없음'))
    expect(await protect('d').request('media', {})).toBe(false)
  })

  test('같은 요청이 겹치면 한 번만 묻는다', async () => {
    confirmMedia.mockResolvedValue(true)
    const { request } = protect('d')
    expect(await Promise.all([request('media', {}), request('media', {})])).toEqual([true, true])
    expect(confirmMedia).toHaveBeenCalledTimes(1)
  })
})

describe('인증서 오류', () => {
  const bad = { ...BAD, error: 'net::ERR_CERT_AUTHORITY_INVALID' }
  const ask = (siteId: string | null = 'd', contents = CONTENTS): Promise<boolean> =>
    guard.trustCertificate(bad, siteId, contents)
  const asProd = (): Site[] => [...CERT_SITES, testSite('p2', `${ORIGIN}/prod`, { env: 'prod' })]

  beforeEach(() => {
    sites = [...CERT_SITES]
  })

  test('승인하면 실행하는 동안 기억하고, 취소하면 다음에 다시 묻는다', async () => {
    confirmCertificate.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    expect(await ask()).toBe(false)
    expect(await ask()).toBe(true)
    guard.sync()
    expect(await ask()).toBe(true)
    expect(confirmCertificate).toHaveBeenCalledTimes(2)
    expect(confirmCertificate.mock.calls[0][0]).toEqual({ site: CERT_DEV, ...bad })
    expect(closeAllConnections).not.toHaveBeenCalled()
  })

  test('묻지 않기로 하면 이미 승인한 인증서만 받는다', async () => {
    const quiet = (): Promise<boolean> => guard.trustCertificate(bad, 'd', CONTENTS, false)
    expect(await quiet()).toBe(false)
    expect(confirmCertificate).not.toHaveBeenCalled()
    confirmCertificate.mockResolvedValueOnce(true)
    expect(await ask()).toBe(true)
    expect(await quiet()).toBe(true)
  })

  test('운영과 origin이 같으면 묻지 않고 차단한다', async () => {
    sites = asProd()
    expect(await ask()).toBe(false)
    expect(confirmCertificate).not.toHaveBeenCalled()
  })

  test('묻는 동안 운영으로 바뀌면 승인해도 차단한다', async () => {
    confirmCertificate.mockImplementationOnce(async () => {
      sites = asProd()
      return true
    })
    expect(await ask()).toBe(false)
  })

  test('승인한 origin에 운영 사이트가 생기면 쓴 연결을 모두 끊고 승인을 잊는다', async () => {
    confirmCertificate.mockResolvedValue(true)
    const other = { session: { closeAllConnections: vi.fn(async () => undefined) } }
    expect(await ask()).toBe(true)
    // 다른 로그인 공간에서도 같은 승인을 썼다.
    expect(await ask('d2', other as unknown as WebContents)).toBe(true)
    sites = asProd()
    guard.sync()
    expect(closeAllConnections).toHaveBeenCalledTimes(1)
    expect(other.session.closeAllConnections).toHaveBeenCalledTimes(1)
    guard.sync()
    expect(closeAllConnections).toHaveBeenCalledTimes(1)
    sites = [...CERT_SITES]
    expect(await ask()).toBe(true)
    expect(confirmCertificate).toHaveBeenCalledTimes(2)
  })

  test('다른 origin이 운영으로 바뀌면 승인을 남긴다', async () => {
    confirmCertificate.mockResolvedValue(true)
    await ask()
    sites = [CERT_DEV, { ...CERT_DEV2, env: 'prod' }]
    guard.sync()
    expect(closeAllConnections).not.toHaveBeenCalled()
    expect(await ask()).toBe(true)
    expect(confirmCertificate).toHaveBeenCalledTimes(1)
  })
})

test('다른 계정의 로그인 공간은 알림을 켠 사이트라도 알림 권한을 주지 않는다', async () => {
  const { request, check } = protect('d', true)
  expect(await request('notifications', {})).toBe(false)
  expect(check('notifications', ORIGIN)).toBe(false)
})
