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
const clearSiteData = vi.fn<(siteId: string) => Promise<void>>()
const openSite = vi.fn<(site: Site, url?: string) => void>()
const onChange = vi.fn()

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
  service = createSiteService({
    sites: store,
    accounts: { removeBySite, list: listAccounts },
    views: { openSite, closeSite: () => void calls.push('close'), clearSiteData },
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
    expect(calls).toEqual(['close', 'accounts', 'storage', 'remove'])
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
