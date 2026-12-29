import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createAccountStore, type AccountInput, type AccountStore } from './account-store'
import type { Cipher } from './crypto'

/** 'enc:' 접두어를 붙이고 거꾸로 적는다. 파일에 평문이 남는지 확인할 수 있다. */
function fakeCipher(overrides: Partial<Cipher> = {}): Cipher {
  return {
    isAvailable: async () => true,
    encrypt: async (plain) => `enc:${[...plain].reverse().join('')}`,
    decrypt: async (data) => ({ plain: [...data.slice(4)].reverse().join(''), stale: false }),
    ...overrides
  }
}

const unavailable = fakeCipher({ isAvailable: async () => false })
const input: AccountInput = {
  siteId: 's1',
  label: '관리자',
  username: 'admin',
  password: 'p@ssw0rd-secret'
}

let dir: string
let accountsPath: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hub-account-'))
  accountsPath = join(dir, 'accounts.json')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const open = (cipher: Cipher = fakeCipher()): Promise<AccountStore> => createAccountStore(dir, cipher)

async function add(store: AccountStore, overrides: Partial<AccountInput> = {}): Promise<string> {
  const result = await store.save({ ...input, ...overrides })
  if (!result.ok) throw new Error(result.reason)
  return result.value.id
}

async function passwordOf(store: AccountStore, id: string): Promise<string> {
  const result = await store.reveal(id)
  if (!result.ok) throw new Error(result.reason)
  return result.value.password
}

describe('account store save', () => {
  test('저장한 계정은 다시 열어도 읽힌다', async () => {
    const id = await add(await open())
    const reopened = await open()
    expect(await reopened.reveal(id)).toEqual({
      ok: true,
      value: { username: 'admin', password: input.password }
    })
  })

  test('암호화를 쓸 수 없으면 저장하지 않는다', async () => {
    const r = await (await open(unavailable)).save(input)
    expect(r).toEqual({ ok: false, reason: 'Windows 암호화를 사용할 수 없어 저장하지 않았습니다.' })
    expect(existsSync(accountsPath)).toBe(false)
  })

  test('암호화에 실패하면 비밀번호를 이유에 넣지 않고 저장하지 않는다', async () => {
    const store = await open(
      fakeCipher({
        encrypt: async (plain) => {
          throw new Error(`fail ${plain}`)
        }
      })
    )
    const r = await store.save(input)
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r)).not.toContain(input.password)
    expect(existsSync(accountsPath)).toBe(false)
  })

  test('파일에 평문 비밀번호가 없다', async () => {
    await add(await open())
    const text = await readFile(accountsPath, 'utf8')
    expect(text).not.toContain(input.password)
    expect(text).not.toContain('password')
  })

  test('잘못된 입력은 저장하지 않는다', async () => {
    const store = await open()
    const bad: unknown[] = [
      { ...input, siteId: '' },
      { ...input, siteId: 1 },
      { ...input, username: '  ' },
      { ...input, username: null },
      { ...input, password: '' },
      { ...input, password: 7 },
      { ...input, label: null },
      { ...input, id: '' },
      { ...input, id: 3 },
      null
    ]
    for (const value of bad) {
      const r = await store.save(value as AccountInput)
      expect(r).toEqual({ ok: false, reason: expect.stringMatching(/[가-힣]/) })
      expect(JSON.stringify(r)).not.toContain(input.password)
    }
    expect(store.list('s1')).toEqual([])
  })

  test('표시 이름이 비면 아이디를 쓰고 모르는 속성은 버린다', async () => {
    const store = await open()
    await add(store, { label: ' ', username: ' user ', memo: 'x' } as Partial<AccountInput>)
    expect(store.list('s1')).toEqual([expect.objectContaining({ label: 'user', username: 'user' })])
    expect(await readFile(accountsPath, 'utf8')).not.toContain('memo')
  })

  test('비밀번호를 비우고 수정하면 기존 비밀번호를 유지한다', async () => {
    const id = await add(await open())
    const store = await open(unavailable)
    const r = await store.save({ ...input, id, label: '새 이름', password: '' })
    expect(r).toEqual({
      ok: true,
      value: { id, siteId: 's1', label: '새 이름', username: 'admin' }
    })
    expect(await passwordOf(await open(), id)).toBe(input.password)
  })

  test('비밀번호를 적고 수정하면 바꾼다', async () => {
    const store = await open()
    const id = await add(store)
    await add(store, { id, password: 'next' })
    expect(store.list('s1')).toHaveLength(1)
    expect(await passwordOf(store, id)).toBe('next')
  })

  test('없는 계정은 수정하지 않는다', async () => {
    const store = await open()
    expect((await store.save({ ...input, id: 'none' })).ok).toBe(false)
    expect(store.list('s1')).toEqual([])
  })

  test('수정하면서 다른 사이트로 옮길 수 없다', async () => {
    const store = await open()
    const id = await add(store)
    expect((await store.save({ ...input, id, siteId: 's2' })).ok).toBe(false)
    expect(store.list('s1')).toHaveLength(1)
    expect(store.list('s2')).toEqual([])
  })

  test('파일에 쓰지 못하면 이유를 돌려준다', async () => {
    const store = await open()
    await mkdir(accountsPath)
    expect(await store.save(input)).toEqual({
      ok: false,
      reason: '계정 파일을 저장하지 못했습니다.'
    })
    expect(store.list('s1')).toEqual([])
  })

  test('동시에 저장해도 항목을 잃지 않는다', async () => {
    const store = await open()
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((username) => add(store, { username })))
    expect((await open()).list('s1').map((a) => a.username)).toEqual(['a', 'b', 'c', 'd', 'e'])
  })
})

describe('account store 읽기', () => {
  test('list는 password와 secret을 포함하지 않는다', async () => {
    const store = await open()
    const id = await add(store)
    await add(store, { siteId: 's2' })
    expect(store.list('s1')).toEqual([{ id, siteId: 's1', label: '관리자', username: 'admin' }])
  })

  test('없는 계정은 reveal하지 않는다', async () => {
    expect((await (await open()).reveal('none')).ok).toBe(false)
  })

  test('복호화 실패는 Result로 돌려주고 항목을 지우지 않는다', async () => {
    const id = await add(await open())
    const before = await readFile(accountsPath, 'utf8')
    const store = await open(
      fakeCipher({
        decrypt: async () => {
          throw new Error('bad key')
        }
      })
    )
    expect(await store.reveal(id)).toEqual({ ok: false, reason: expect.any(String) })
    expect(store.list('s1')).toHaveLength(1)
    expect(await readFile(accountsPath, 'utf8')).toBe(before)
  })

  const stale = (overrides: Partial<Cipher> = {}): Cipher =>
    fakeCipher({
      encrypt: async (plain) => `new:${[...plain].reverse().join('')}`,
      decrypt: async (data) => ({
        plain: [...data.slice(4)].reverse().join(''),
        stale: data.startsWith('enc:')
      }),
      ...overrides
    })

  test('stale이면 다시 암호화해 저장한다', async () => {
    const id = await add(await open())
    expect(await passwordOf(await open(stale()), id)).toBe(input.password)
    expect(await readFile(accountsPath, 'utf8')).toContain('new:')
    expect(await passwordOf(await open(stale()), id)).toBe(input.password)
  })

  test('다시 암호화하지 못해도 비밀번호는 돌려주고 기존 값을 둔다', async () => {
    const id = await add(await open())
    const before = await readFile(accountsPath, 'utf8')
    const encrypt = async (): Promise<string> => {
      throw new Error('no key')
    }
    expect(await passwordOf(await open(stale({ encrypt })), id)).toBe(input.password)
    expect(await passwordOf(await open(stale({ isAvailable: async () => false })), id)).toBe(
      input.password
    )
    expect(await readFile(accountsPath, 'utf8')).toBe(before)
  })

  test('다시 암호화하는 동안 바뀐 비밀번호를 덮어쓰지 않는다', async () => {
    const id = await add(await open())
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const decrypting = vi.fn()
    const base = stale()
    const store = await open(
      stale({
        decrypt: async (data) => {
          decrypting()
          await gate
          return base.decrypt(data)
        }
      })
    )
    const reading = store.reveal(id)
    await vi.waitFor(() => expect(decrypting).toHaveBeenCalled())
    await add(store, { id, password: 'changed-meanwhile' })
    release()
    await reading
    expect(await passwordOf(await open(stale()), id)).toBe('changed-meanwhile')
  })

  test('compare: 없음 new, 비밀번호 다름 changed, 같음 same', async () => {
    const store = await open()
    await add(store)
    expect(await store.compare('s1', 'other', input.password)).toBe('new')
    expect(await store.compare('s2', 'admin', input.password)).toBe('new')
    expect(await store.compare('s1', 'admin', 'wrong')).toBe('changed')
    expect(await store.compare('s1', ' admin ', input.password)).toBe('same')
  })

  test('compare는 같은 아이디 중 하나라도 같으면 same, 읽지 못하면 changed', async () => {
    const store = await open()
    await add(store, { password: 'first' })
    await add(store, { password: 'second' })
    expect(await store.compare('s1', 'admin', 'second')).toBe('same')
    const broken = await open(
      fakeCipher({
        decrypt: async () => {
          throw new Error('bad key')
        }
      })
    )
    expect(await broken.compare('s1', 'admin', 'second')).toBe('changed')
  })
})

describe('account store 삭제와 손상', () => {
  test('remove 후 다시 읽어도 없다', async () => {
    const store = await open()
    const a = await add(store, { username: 'a' })
    await add(store, { username: 'b' })
    await store.remove(a)
    await store.remove('none')
    expect((await open()).list('s1').map((x) => x.username)).toEqual(['b'])
  })

  test('removeBySite는 그 사이트의 계정만 지운다', async () => {
    const store = await open()
    await add(store)
    await add(store, { username: 'b' })
    await add(store, { siteId: 's2' })
    await store.removeBySite('s1')
    const reopened = await open()
    expect(reopened.list('s1')).toEqual([])
    expect(reopened.list('s2')).toHaveLength(1)
  })

  const stored = { id: '1', siteId: 's1', label: 'l', username: 'u', secret: 'enc:x' }
  test.each([
    ['배열이 아님', {}],
    ['항목이 객체가 아님', ['x']],
    ['secret 없음', [{ ...stored, secret: undefined }]],
    ['username이 문자가 아님', [{ ...stored, username: 1 }]],
    ['label이 문자가 아님', [{ ...stored, label: null }]],
    ['id 중복', [stored, stored]]
  ])('저장 파일 형식이 다르면 보존하고 알린다: %s', async (_, content) => {
    const text = JSON.stringify(content)
    await writeFile(accountsPath, text)
    const store = await open()
    expect(store.list('s1')).toEqual([])
    expect(await readFile(store.recoveredFrom!, 'utf8')).toBe(text)
  })

  test('moveSite는 비밀번호를 그대로 두고 사이트만 바꾼다', async () => {
    const store = await open()
    const id = await add(store)
    await add(store, { siteId: 's2' })
    await store.moveSite('s1', 's3')
    const again = await open()
    expect(again.siteIds()).toEqual(['s3', 's2'])
    expect(again.list('s3').map((account) => account.id)).toEqual([id])
    expect(await passwordOf(again, id)).toBe(input.password)
  })

  test('정상 파일이면 recoveredFrom이 없다', async () => {
    expect((await open()).recoveredFrom).toBeNull()
  })
})
