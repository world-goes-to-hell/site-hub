import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { testSite } from '../shared/test-site'
import type { AccountInput, Result, Site } from '../shared/types'
import { createAccountService, type AccountService } from './account-service'
import { createAccountStore, type AccountStore } from './store/account-store'
import type { Cipher } from './store/crypto'

const PASSWORD = 'p@ssw0rd-secret'
const DUPLICATE = '이 사이트에 같은 아이디의 계정이 이미 있습니다.'

const cipher: Cipher = {
  isAvailable: async () => true,
  encrypt: async (plain) => `enc:${[...plain].reverse().join('')}`,
  decrypt: async (data) => ({ plain: [...data.slice(4)].reverse().join(''), stale: false })
}

const writeText = vi.fn<(text: string) => Promise<void>>()
const copySecret = vi.fn<(text: string) => Promise<void>>()
const onAccountsEdited = vi.fn<(siteId: string, usernames: readonly string[]) => void>()
const onAccountGone = vi.fn<(accountId: string) => void>()

let dir: string
let sites: Site[]
let store: AccountStore
let service: AccountService

beforeEach(async () => {
  vi.resetAllMocks()
  dir = await mkdtemp(join(tmpdir(), 'hub-account-service-'))
  sites = [testSite('a', 'https://a.example.com/'), testSite('b', 'https://b.example.com/')]
  store = await createAccountStore(dir, cipher)
  let tail: Promise<unknown> = Promise.resolve()
  service = createAccountService({
    sites: () => sites,
    accounts: store,
    inOrder: (task) => {
      const done = tail.then(task)
      tail = done.catch(() => undefined)
      return done
    },
    clipboard: { writeText, copySecret },
    onAccountsEdited,
    onAccountGone
  })
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const input = (overrides: Partial<AccountInput> = {}): AccountInput => ({
  siteId: 'a',
  label: '관리자',
  username: 'admin',
  password: PASSWORD,
  ...overrides
})

async function add(overrides: Partial<AccountInput> = {}): Promise<string> {
  const saved = await service.save(input(overrides))
  if (!saved.ok) throw new Error(saved.reason)
  return saved.value.id
}

const reasonOf = (result: Result<unknown>): string | null => (result.ok ? null : result.reason)

const passwordOf = async (id: string): Promise<string | null> => {
  const revealed = await store.reveal(id)
  return revealed.ok ? revealed.value.password : null
}

describe('목록', () => {
  test('그 사이트의 계정을 비밀번호 없이 돌려준다', async () => {
    const id = await add()
    await add({ siteId: 'b' })
    expect(service.list('a')).toEqual({
      ok: true,
      value: [{ id, siteId: 'a', label: '관리자', username: 'admin' }]
    })
  })

  test('없는 사이트는 거절한다', () => {
    expect(service.list('none').ok).toBe(false)
  })
})

describe('저장', () => {
  test.each([
    ['객체가 아님', 'x'],
    ['사이트 id가 글자가 아님', { ...input(), siteId: 1 }],
    ['id가 글자가 아님', { ...input(), id: 1 }],
    ['표시 이름이 글자가 아님', { ...input(), label: null }],
    ['아이디가 글자가 아님', { ...input(), username: ['a'] }],
    ['비밀번호가 글자가 아님', { ...input(), password: 3 }],
    ['표시 이름이 너무 긺', input({ label: 'a'.repeat(257) })],
    ['아이디가 너무 긺', input({ username: 'a'.repeat(257) })],
    ['비밀번호가 너무 긺', input({ password: 'a'.repeat(1025) })],
    ['없는 사이트', input({ siteId: 'none' })],
    ['없는 계정', input({ id: 'none' })]
  ])('저장하지 않는다: %s', async (_name, raw) => {
    expect((await service.save(raw)).ok).toBe(false)
    expect(store.list('a')).toEqual([])
  })

  test('등록하지 않은 주소에도 저장하고, 등록한 사이트의 주소나 잘못된 주소에는 저장하지 않는다', async () => {
    const siteId = 'web:https://login.example.net'
    const id = await add({ siteId })
    expect(service.list(siteId)).toMatchObject({ ok: true, value: [{ id, siteId }] })
    expect((await service.remove(id)).ok).toBe(true)
    for (const bad of ['web:https://a.example.com', 'web:https://x.example.net/path', 'web:']) {
      expect((await service.save(input({ siteId: bad }))).ok).toBe(false)
    }
  })

  test('길이 안내에 입력한 값을 넣지 않는다', async () => {
    const long = 'z'.repeat(1025)
    expect(reasonOf(await service.save(input({ password: long })))).not.toContain('zzz')
  })

  test('한 사이트에 같은 아이디를 두 번 저장하지 않고 덮어쓰지도 않는다', async () => {
    const id = await add()
    const again = await service.save(input({ label: '둘째', username: ' admin ', password: 'x' }))
    expect(reasonOf(again)).toBe(DUPLICATE)
    expect(store.list('a')).toHaveLength(1)
    expect(await passwordOf(id)).toBe(PASSWORD)
    expect((await service.save(input({ siteId: 'b' }))).ok).toBe(true)
  })

  test('동시에 두 번 요청해도 하나만 저장한다', async () => {
    const results = await Promise.all([service.save(input()), service.save(input())])
    expect(results.map((result) => result.ok)).toEqual([true, false])
    expect(store.list('a')).toHaveLength(1)
  })

  test('다른 계정의 아이디로 바꿀 수 없다', async () => {
    await add()
    const other = await add({ username: 'other' })
    const renamed = await service.save(input({ id: other, username: 'admin', password: '' }))
    expect(reasonOf(renamed)).toBe(DUPLICATE)
  })

  test('비밀번호를 비우고 수정하면 기존 값을 둔다', async () => {
    const id = await add()
    expect((await service.save(input({ id, label: '새 이름', password: '' }))).ok).toBe(true)
    expect(await passwordOf(id)).toBe(PASSWORD)
  })

  test('다른 사이트의 계정은 수정할 수 없다', async () => {
    const id = await add()
    expect((await service.save(input({ id, siteId: 'b', password: 'x' }))).ok).toBe(false)
    expect(await passwordOf(id)).toBe(PASSWORD)
  })

  test('표시 이름만 바꾸면 저장 제안은 그대로 두도록 알리지 않는다', async () => {
    const id = await add()
    onAccountsEdited.mockClear()
    await service.save(input({ id, label: '새 이름', password: '' }))
    expect(onAccountsEdited).not.toHaveBeenCalled()
    await service.save(input({ id, password: 'new-pw' }))
    expect(onAccountsEdited).toHaveBeenCalledWith('a', ['admin'])
  })

  test('바뀐 아이디를 전후 모두 알린다', async () => {
    const id = await add()
    expect(onAccountsEdited).toHaveBeenLastCalledWith('a', ['admin'])
    await service.save(input({ id, username: 'renamed', password: '' }))
    expect(onAccountsEdited).toHaveBeenLastCalledWith('a', ['admin', 'renamed'])
  })
})

describe('삭제', () => {
  test('지우고 알린다', async () => {
    const id = await add()
    onAccountsEdited.mockClear()
    expect(await service.remove(id)).toEqual({ ok: true, value: null })
    expect(store.list('a')).toEqual([])
    expect(onAccountsEdited).toHaveBeenCalledWith('a', ['admin'])
  })

  test('없는 계정은 지웠다고 하지 않는다', async () => {
    expect((await service.remove('none')).ok).toBe(false)
    expect(onAccountsEdited).not.toHaveBeenCalled()
  })
})

describe('복사', () => {
  test('아이디는 그대로 복사한다', async () => {
    const id = await add()
    expect(await service.copyUsername(id)).toEqual({ ok: true, value: null })
    expect(writeText).toHaveBeenCalledWith('admin')
    expect(copySecret).not.toHaveBeenCalled()
  })

  test('비밀번호는 감시하는 복사로만 보내고 돌려주지 않는다', async () => {
    const id = await add()
    expect(await service.copyPassword(id)).toEqual({ ok: true, value: null })
    expect(copySecret).toHaveBeenCalledWith(PASSWORD)
    expect(writeText).not.toHaveBeenCalled()
  })

  test('없는 계정은 복사하지 않는다', async () => {
    expect((await service.copyUsername('none')).ok).toBe(false)
    expect((await service.copyPassword('none')).ok).toBe(false)
    expect(writeText).not.toHaveBeenCalled()
    expect(copySecret).not.toHaveBeenCalled()
  })

  test('클립보드 오류에 비밀번호를 넣지 않는다', async () => {
    const id = await add()
    copySecret.mockRejectedValue(new Error(`fail ${PASSWORD}`))
    const copied = await service.copyPassword(id)
    expect(copied.ok).toBe(false)
    expect(JSON.stringify(copied)).not.toContain(PASSWORD)
  })
})

describe('로그인을 버려야 하는 계정', () => {
  test('지우거나 아이디를 바꾸면 알리고, 비밀번호만 바꾸면 알리지 않는다', async () => {
    const id = await add()
    await service.save(input({ id, password: 'other-pw' }))
    expect(onAccountGone).not.toHaveBeenCalled()
    await service.save(input({ id, username: 'park', password: '' }))
    expect(onAccountGone.mock.calls).toEqual([[id]])
    await service.remove(id)
    expect(onAccountGone.mock.calls).toEqual([[id], [id]])
  })
})
