import { beforeEach, describe, expect, test, vi } from 'vitest'
import { testSite } from '../shared/test-site'
import type { AccountSummary, Result, Site, SiteInput } from '../shared/types'
import { createSiteService, type SiteService } from './site-service'

const OLD = testSite('a', 'https://old.example.com/app')
const { id: _id, order: _order, ...INPUT } = OLD
const MOVED: SiteInput = { ...INPUT, url: 'https://new.example.com/app' }

let calls: string[]
let service: SiteService
let sites: Site[]

const store = {
  list: () => sites,
  create: vi.fn<(input: SiteInput) => Promise<Result<Site>>>(),
  update: vi.fn<(id: string, input: SiteInput) => Promise<Result<Site>>>(),
  remove: vi.fn<(id: string) => Promise<void>>(),
  reorder: vi.fn<(ids: string[]) => Promise<void>>()
}
const removeBySite = vi.fn<(siteId: string) => Promise<void>>()
const listAccounts = vi.fn<(siteId: string) => AccountSummary[]>()
const webIds = vi.fn<() => readonly string[]>()
const moveSite = vi.fn<(from: string, to: string) => Promise<void>>()
const clearSiteData = vi.fn<(siteId: string) => Promise<void>>()
const openSite = vi.fn<(site: Site, url?: string) => void>()
const openAccount = vi.fn<(site: Site, account: { id: string; label: string } | null) => void>()
const onChange = vi.fn()
const removeScreens = vi.fn<(siteId: string) => Promise<Result<null>>>()

beforeEach(() => {
  calls = []
  sites = [OLD]
  const log = (name: string) => async (): Promise<void> => void calls.push(name)
  store.update.mockReset().mockImplementation(async (id, input) => {
    calls.push('update')
    return { ok: true, value: { ...input, id, order: 0 } }
  })
  store.remove.mockReset().mockImplementation(log('remove'))
  store.reorder.mockReset().mockResolvedValue(undefined)
  removeBySite.mockReset().mockImplementation(log('accounts'))
  clearSiteData.mockReset().mockImplementation(log('storage'))
  openSite.mockReset()
  openAccount.mockReset()
  removeScreens.mockReset().mockImplementation(async () => {
    calls.push('screens')
    return { ok: true, value: null }
  })
  webIds.mockReset().mockReturnValue([])
  moveSite.mockReset().mockResolvedValue(undefined)
  service = createSiteService({
    sites: store,
    accounts: { removeBySite, list: listAccounts, siteIds: webIds, moveSite },
    views: { openSite, openAccount, closeSite: () => void calls.push('close'), clearSiteData },
    screens: { removeSite: removeScreens },
    onChange
  })
})

describe('update', () => {
  test('origin이 바뀌면 새 주소를 저장하기 전에 계정과 로그인 정보를 지운다', async () => {
    expect((await service.update('a', MOVED, false)).ok).toBe(true)
    expect(calls).toEqual(['close', 'accounts', 'storage', 'update'])
  })

  test('keepAccounts면 origin이 바뀌어도 지우지 않는다', async () => {
    await service.update('a', MOVED, true)
    expect(calls).toEqual(['close', 'update'])
  })

  test('origin이 같으면 탭과 계정을 그대로 둔다', async () => {
    await service.update('a', { ...INPUT, name: '새 이름' }, false)
    expect(calls).toEqual(['update'])
  })

  test('입력이 잘못되면 아무것도 지우지 않는다', async () => {
    expect((await service.update('a', { ...MOVED, name: '' }, false)).ok).toBe(false)
    expect(calls).toEqual([])
  })

  test('계정을 지우지 못하면 새 주소를 저장하지 않는다', async () => {
    removeBySite.mockRejectedValue(new Error('EBUSY'))
    expect((await service.update('a', MOVED, false)).ok).toBe(false)
    expect(store.update).not.toHaveBeenCalled()
  })

  test('지운 뒤 저장에 실패하면 지워졌다는 사실을 알린다', async () => {
    store.update.mockResolvedValue({ ok: false, reason: '저장 실패.' })
    const result = await service.update('a', MOVED, false)
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('이미 지웠습니다') })
  })
})

describe('remove', () => {
  test('사이트 항목은 계정과 로그인 정보를 지운 뒤 마지막에 지운다', async () => {
    expect(await service.remove('a')).toEqual({ ok: true, value: null })
    // 바로 가기는 사이트를 지운 뒤에 지운다. 먼저 지우면 삭제가 실패했을 때 되살릴 수 없다.
    expect(calls).toEqual(['close', 'accounts', 'storage', 'remove', 'screens'])
  })

  test.each([
    ['계정', removeBySite],
    ['로그인 정보', clearSiteData]
  ])('%s 삭제에 실패하면 사이트 항목을 남긴다', async (_name, step) => {
    step.mockRejectedValue(new Error('EBUSY'))
    expect((await service.remove('a')).ok).toBe(false)
    expect(store.remove).not.toHaveBeenCalled()
  })

  test('항목을 지우지 못하면 실패를 돌려준다', async () => {
    store.remove.mockRejectedValue(new Error('EBUSY'))
    expect((await service.remove('a')).ok).toBe(false)
  })

  test('없는 사이트는 실패다', async () => {
    expect((await service.remove('x')).ok).toBe(false)
    expect(calls).toEqual([])
  })

  test('지우는 동안에는 그 사이트를 열지 않고, 실패하면 다시 열 수 있다', async () => {
    let reject: (error: Error) => void = () => undefined
    clearSiteData.mockReturnValue(new Promise((_, no) => (reject = no)))
    const removing = service.remove('a')
    await vi.waitFor(() => expect(clearSiteData).toHaveBeenCalled())
    service.open('a')
    expect(openSite).not.toHaveBeenCalled()
    reject(new Error('EBUSY'))
    await removing
    service.open('a')
    expect(openSite).toHaveBeenCalledOnce()
  })
})

test('주소줄로 연 주소의 계정은 그 주소를 등록하면 그 사이트로 옮긴다', async () => {
  webIds.mockReturnValue(['a', 'web:https://new.example.com', 'web:https://other.example.com'])
  store.create.mockImplementation(async (input) => {
    const created = { ...input, id: 'n', order: 1 }
    sites = [...sites, created]
    return { ok: true, value: created }
  })
  moveSite.mockRejectedValueOnce(new Error('disk'))
  expect((await service.create(MOVED)).ok).toBe(true)
  expect(moveSite.mock.calls).toEqual([['web:https://new.example.com', 'n']])
  expect(onChange).toHaveBeenCalled()
})

test('순서를 저장하지 못하면 실패를 돌려준다', async () => {
  store.reorder.mockRejectedValue(new Error('EBUSY'))
  expect((await service.reorder(['a'])).ok).toBe(false)
})

test('http, https가 아닌 주소로는 열지 않는다', () => {
  expect(service.open('a', 'file:///C:/Windows/win.ini').ok).toBe(false)
  expect(openSite).not.toHaveBeenCalled()
})

test('저장한 계정은 있는지만 알려 준다', () => {
  const account = { id: 'x', siteId: 'a', label: 'u', username: 'u' }
  listAccounts.mockImplementation((siteId) => (siteId === 'a' ? [account] : []))
  expect(service.hasAccounts('a')).toBe(true)
  expect(service.hasAccounts('b')).toBe(false)
})

describe('openAccount', () => {
  const kim: AccountSummary = { id: 'k', siteId: 'a', label: '김', username: 'kim' }

  test('그 사이트에 저장한 계정만 연다', () => {
    listAccounts.mockReturnValue([kim])
    expect(service.openAccount('a', 'k').ok).toBe(true)
    expect(openAccount).toHaveBeenCalledWith(OLD, { id: 'k', label: '김' })
    expect(service.openAccount('a', 'other').ok).toBe(false)
    expect(openAccount).toHaveBeenCalledTimes(1)
  })

  test('계정 없이 열면 새로 로그인이다', () => {
    expect(service.openAccount('a', null).ok).toBe(true)
    expect(openAccount).toHaveBeenCalledWith(OLD, null)
  })

  test('없는 사이트는 열지 않는다', () => {
    expect(service.openAccount('nope', null).ok).toBe(false)
    expect(openAccount).not.toHaveBeenCalled()
  })
})
