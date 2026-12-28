import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Cipher } from './crypto'
import { createSessionStore } from './session-store'

const tab = (path: string) => ({ siteId: 's', url: `https://atlas.example.co.kr/${path}` })
const cipher: Cipher = {
  isAvailable: async () => true,
  encrypt: async (plain) => Buffer.from(plain).toString('base64'),
  decrypt: async (data) => ({ plain: Buffer.from(data, 'base64').toString(), stale: false })
}
let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hub-session-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('탭 저장소', () => {
  it('마지막에 받은 탭을 적고 다시 읽는다', async () => {
    const store = await createSessionStore(dir, cipher)
    expect(store.last.tabs).toEqual([])
    store.save({ tabs: [tab('a')], active: null })
    store.save({ tabs: [tab('a'), tab('b')], active: 1 })
    await store.flush()
    expect((await createSessionStore(dir, cipher)).last).toEqual({ tabs: [tab('a'), tab('b')], active: 1 })
  })

  it('앱을 끝내며 닫는 탭은 적지 않고, 취소하면 다시 적는다', async () => {
    const store = await createSessionStore(dir, cipher)
    store.save({ tabs: [tab('a')], active: 0 })
    store.freeze()
    store.save({ tabs: [], active: null })
    await store.flush()
    expect((await createSessionStore(dir, cipher)).last.tabs).toHaveLength(1)
    // 멈춘 동안 바뀐 탭은 다시 부르지 않아도 적는다.
    store.resume()
    await store.flush()
    expect((await createSessionStore(dir, cipher)).last.tabs).toEqual([])
  })

  it('손상된 파일이면 빈 목록으로 시작한다', async () => {
    await writeFile(join(dir, 'session.json'), '{broken')
    expect((await createSessionStore(dir, cipher)).last).toEqual({ tabs: [], active: null })
  })

  it('주소를 그대로 적지 않고, 암호화하거나 풀지 못하면 적지 않거나 비운다', async () => {
    const store = await createSessionStore(dir, cipher)
    store.save({ tabs: [tab('a?token=secret')], active: 0 })
    await store.flush()
    expect(await readFile(join(dir, 'session.json'), 'utf8')).not.toContain('secret')
    const broken: Cipher = {
      ...cipher,
      encrypt: () => Promise.reject(new Error('키 없음')),
      decrypt: () => Promise.reject(new Error('키 없음'))
    }
    const other = await createSessionStore(dir, broken)
    expect(other.last.tabs).toEqual([])
    other.save({ tabs: [tab('b')], active: 0 })
    await other.flush()
    expect((await createSessionStore(dir, cipher)).last.tabs).toEqual([tab('a?token=secret')])
  })

  it('파일을 읽을 수 없어도 빈 목록으로 시작한다', async () => {
    await mkdir(join(dir, 'session.json'))
    expect((await createSessionStore(dir, cipher)).last.tabs).toEqual([])
  })
})
