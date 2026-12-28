import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { Site, SiteInput } from '../../shared/types'
import { createSiteStore, type SiteStore } from './site-store'

const input: SiteInput = {
  name: '그룹웨어',
  url: 'https://ex.co.kr/aaa/main',
  scope: '',
  project: null,
  env: 'common',
  favorite: false,
  color: 'navy',
  autoOpen: false,
  notify: false
}

let dir: string
let sitesPath: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hub-site-'))
  sitesPath = join(dir, 'sites.json')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function add(store: SiteStore, overrides: Partial<SiteInput> = {}): Promise<Site> {
  const result = await store.create({ ...input, ...overrides })
  if (!result.ok) throw new Error(result.reason)
  return result.value
}

const names = (store: SiteStore): string[] => store.list().map((site) => site.name)

describe('site store', () => {
  test('create는 검사해서 정리한 값을 저장하고 다시 열어도 같다', async () => {
    const store = await createSiteStore(dir)
    const a = await add(store, { name: ' 웹 ', project: ' p ' })
    const b = await add(store, { url: 'http://ex.co.kr:8080/가 나/x', scope: '/가 나' })
    expect(a).toMatchObject({ name: '웹', project: 'p', scope: '/aaa', order: 0 })
    expect(b.order).toBe(1)
    expect(a.id).not.toBe(b.id)
    const reopened = await createSiteStore(dir)
    expect(reopened.list()).toEqual([a, b])
    expect(reopened.recoveredFrom).toBeNull()
  })

  test('잘못된 입력은 이유를 돌려주고 저장하지 않는다', async () => {
    const store = await createSiteStore(dir)
    const bad: unknown[] = [
      { ...input, name: ' ' },
      { ...input, url: 'file:///c:/x' },
      { ...input, env: 'stage' },
      { ...input, env: 'toString' },
      { ...input, color: 'pink' },
      { ...input, favorite: 'true' },
      { ...input, autoOpen: 1 },
      { ...input, notify: undefined },
      { ...input, name: 3 },
      { ...input, url: null },
      { ...input, scope: [] },
      { ...input, project: 5 },
      null,
      'site',
      []
    ]
    for (const value of bad) {
      const result = await store.create(value as SiteInput)
      expect(result).toEqual({ ok: false, reason: expect.stringMatching(/[가-힣]/) })
    }
    expect(store.list()).toEqual([])
  })

  test('모르는 속성과 id, order는 받지 않는다', async () => {
    const store = await createSiteStore(dir)
    const site = await add(store, { id: 'x', order: 99, password: 'pw' } as Partial<SiteInput>)
    expect(site.id).not.toBe('x')
    expect(site.order).toBe(0)
    expect(site).not.toHaveProperty('password')
    expect(await readFile(sitesPath, 'utf8')).not.toContain('password')
  })

  test('site update는 id와 order를 유지한다', async () => {
    const store = await createSiteStore(dir)
    await add(store)
    const b = await add(store)
    const result = await store.update(b.id, { ...input, name: '새 이름', env: 'prod' })
    expect(result).toEqual({
      ok: true,
      value: { ...b, name: '새 이름', env: 'prod' }
    })
    expect((await createSiteStore(dir)).list()[1]).toEqual({ ...b, name: '새 이름', env: 'prod' })
  })

  test('없는 사이트나 잘못된 값으로는 update하지 않는다', async () => {
    const store = await createSiteStore(dir)
    const a = await add(store)
    expect((await store.update('none', input)).ok).toBe(false)
    expect((await store.update(a.id, { ...input, url: 'ftp://x' })).ok).toBe(false)
    expect(store.list()).toEqual([a])
  })

  test('remove 후 다시 읽어도 없다', async () => {
    const store = await createSiteStore(dir)
    const a = await add(store, { name: 'a' })
    await add(store, { name: 'b' })
    await store.remove(a.id)
    await store.remove('none')
    const reopened = await createSiteStore(dir)
    expect(names(reopened)).toEqual(['b'])
    expect(reopened.list()[0].order).toBe(0)
  })

  test('reorder는 적은 순서대로 두고 빠진 항목은 뒤에 남긴다', async () => {
    const store = await createSiteStore(dir)
    const a = await add(store, { name: 'a' })
    await add(store, { name: 'b' })
    const c = await add(store, { name: 'c' })
    await store.reorder([c.id, 'none', a.id, c.id])
    expect(names(store)).toEqual(['c', 'a', 'b'])
    expect(store.list().map((site) => site.order)).toEqual([0, 1, 2])
    await store.reorder('abc' as unknown as string[])
    expect(names(await createSiteStore(dir))).toEqual(['c', 'a', 'b'])
  })

  test('동시에 저장해도 항목을 잃지 않는다', async () => {
    const store = await createSiteStore(dir)
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((name) => add(store, { name })))
    const reopened = await createSiteStore(dir)
    expect(names(reopened)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(reopened.list().map((site) => site.order)).toEqual([0, 1, 2, 3, 4])
  })

  test('파일에 쓰지 못하면 이유를 돌려주고 목록을 바꾸지 않는다', async () => {
    const store = await createSiteStore(dir)
    await mkdir(sitesPath)
    expect(await store.create(input)).toEqual({
      ok: false,
      reason: '사이트 파일을 저장하지 못했습니다.'
    })
    expect(store.list()).toEqual([])
  })

  const stored = { ...input, id: '1', scope: '/aaa', order: 0 }
  test.each([
    ['배열이 아님', { sites: [] }],
    ['항목이 객체가 아님', [null]],
    ['id 없음', [{ ...stored, id: '' }]],
    ['order가 숫자가 아님', [{ ...stored, order: '0' }]],
    ['env가 다름', [{ ...stored, env: 'stage' }]],
    ['주소가 http(s)가 아님', [{ ...stored, url: 'javascript:alert(1)' }]],
    ['id 중복', [stored, stored]]
  ])('저장 파일 형식이 다르면 보존하고 알린다: %s', async (_, content) => {
    const text = JSON.stringify(content)
    await writeFile(sitesPath, text)
    const store = await createSiteStore(dir)
    expect(store.list()).toEqual([])
    expect(await readFile(store.recoveredFrom!, 'utf8')).toBe(text)
  })
})
