import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { SCREEN_LIMITS } from '../../shared/screens'
import type { Cipher } from './crypto'
import { createScreenStore, type ScreenStore } from './screen-store'

/** 'enc:' 접두어를 붙이고 거꾸로 적는다. 파일에 평문이 남는지 확인할 수 있다. */
function fakeCipher(overrides: Partial<Cipher> = {}): Cipher {
  return {
    isAvailable: async () => true,
    encrypt: async (plain) => `enc:${[...plain].reverse().join('')}`,
    decrypt: async (data) => ({ plain: [...data.slice(4)].reverse().join(''), stale: false }),
    ...overrides
  }
}

const input = { siteId: 's1', name: '게시판', path: '/main/board?token=abc' }

let dir: string
let path: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hub-screen-'))
  path = join(dir, 'screens.json')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const open = (cipher: Cipher = fakeCipher()): Promise<ScreenStore> => createScreenStore(dir, cipher)

async function add(store: ScreenStore, overrides: Partial<typeof input> = {}): Promise<string> {
  const result = await store.save({ ...input, ...overrides })
  if (!result.ok) throw new Error(result.reason)
  return result.value.id
}

describe('createScreenStore', () => {
  test('저장한 화면을 다시 열고, 주소는 파일에 평문으로 남기지 않는다', async () => {
    const id = await add(await open())
    expect((await open()).list()).toEqual([{ id, ...input }])
    expect(await readFile(path, 'utf8')).not.toContain('token=abc')
  })

  test('같은 화면을 다시 저장하거나 id로 고치면 이름만 바뀐다', async () => {
    const store = await open()
    const id = await add(store)
    expect(await add(store, { name: '공지' })).toBe(id)
    await store.save({ ...input, id, name: '새 이름' })
    expect(store.list()).toEqual([{ id, ...input, name: '새 이름' }])
  })

  test('화면 하나를 지우고, 사이트를 지우면 그 화면을 모두 지운다', async () => {
    const store = await open()
    const first = await add(store)
    await add(store, { path: '/main/a' })
    const other = await add(store, { siteId: 's2' })
    await store.remove(first)
    expect(store.list()).toHaveLength(2)
    await store.removeSite('s1')
    expect((await open()).list().map(({ id }) => id)).toEqual([other])
  })

  test('형식이 다른 값과 없는 id는 저장하지 않는다', async () => {
    const store = await open()
    expect((await store.save({ ...input, name: '  ' })).ok).toBe(false)
    expect((await store.save({ ...input, path: 'main' })).ok).toBe(false)
    expect((await store.save({ ...input, id: 'gone' })).ok).toBe(false)
    expect(store.list()).toEqual([])
  })

  test('긴 이름은 잘라 저장한다', async () => {
    const store = await open()
    await add(store, { name: '가'.repeat(SCREEN_LIMITS.name + 20) })
    expect(store.list()[0].name).toHaveLength(SCREEN_LIMITS.name)
  })

  test(`${SCREEN_LIMITS.count}개를 넘으면 저장하지 않는다`, async () => {
    const full = Array.from({ length: SCREEN_LIMITS.count }, (_, index) => ({
      id: String(index),
      siteId: 's1',
      name: 'x',
      path: `/${index}`
    }))
    await writeFile(path, JSON.stringify({ sealed: await fakeCipher().encrypt(JSON.stringify(full)) }))
    const store = await open()
    expect((await store.save(input)).ok).toBe(false)
    expect((await store.save({ ...full[0], name: '고침' })).ok).toBe(true)
  })

  test('암호화를 쓸 수 없으면 저장하지 않는다', async () => {
    const store = await open(fakeCipher({ isAvailable: async () => false }))
    expect((await store.save(input)).ok).toBe(false)
    expect(store.list()).toEqual([])
    expect(existsSync(path)).toBe(false)
  })

  const failing = (): Cipher =>
    fakeCipher({
      decrypt: async () => {
        throw new Error('decrypt')
      }
    })

  test('두 번 읽지 못해도 먼저 남긴 파일을 덮어쓰지 않는다', async () => {
    await writeFile(path, JSON.stringify({ sealed: 'first' }))
    expect((await open(failing())).recoveredFrom).toBe(`${path}.bak`)
    await writeFile(path, JSON.stringify({ sealed: 'second' }))
    expect((await open(failing())).recoveredFrom).toBe(`${path}.1.bak`)
    expect(await readFile(`${path}.bak`, 'utf8')).toContain('first')
  })

  test('암호화를 잠시 쓸 수 없으면 파일을 옮기지도 덮어쓰지도 않는다', async () => {
    await add(await open())
    const before = await readFile(path, 'utf8')
    let available = false
    const store = await open(fakeCipher({ isAvailable: async () => available }))
    available = true
    expect((await store.save(input)).ok).toBe(false)
    expect(await readFile(path, 'utf8')).toBe(before)
    expect(existsSync(`${path}.bak`)).toBe(false)
  })

  test('항목 하나라도 형식이 다르면 파일 전체를 남겨 둔다', async () => {
    const items = JSON.stringify([{ id: '1', ...input }, { id: '2' }])
    await writeFile(path, JSON.stringify({ sealed: await fakeCipher().encrypt(items) }))
    const store = await open()
    expect([store.list(), store.recoveredFrom]).toEqual([[], `${path}.bak`])
  })

  test('읽지 못한 파일은 덮어쓰지 않고 남겨 둔다', async () => {
    await writeFile(path, JSON.stringify({ sealed: 'broken' }))
    const store = await open(
      fakeCipher({
        decrypt: async () => {
          throw new Error('decrypt')
        }
      })
    )
    expect(store.list()).toEqual([])
    expect(await readFile(`${path}.bak`, 'utf8')).toContain('broken')
  })
})
