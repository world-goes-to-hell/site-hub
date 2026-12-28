import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { testSite } from '../shared/test-site'
import type { Site, SiteInput } from '../shared/types'
import { createSiteListTransfer, type SiteListTransfer } from './site-list-transfer'

let dir: string
let file: string
let sites: Site[]
let picked: string | null

function transfer(): SiteListTransfer {
  return createSiteListTransfer({
    sites: {
      list: () => sites,
      create: async (input: SiteInput) => {
        const site = { ...input, id: `new-${sites.length}`, order: sites.length }
        sites = [...sites, site]
        return { ok: true, value: site }
      }
    },
    inOrder: (task) => task(),
    askSavePath: async () => picked,
    askOpenPath: async () => picked
  })
}

const entry = (name: string, extra: object = {}): object => ({
  name,
  url: `https://${name}.example.com/`,
  scope: '',
  project: null,
  env: 'common',
  color: 'navy',
  favorite: false,
  autoOpen: false,
  notify: false,
  ...extra
})

const write = (entries: unknown, head: object = { app: 'Site.Hub', version: 1 }): Promise<void> =>
  writeFile(file, JSON.stringify({ ...head, sites: entries }))

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hub-list-'))
  file = join(dir, 'sites.json')
  picked = file
  sites = []
})

afterEach(() => rm(dir, { recursive: true, force: true }))

describe('내보내기', () => {
  test('순서대로 적고 id와 순서 값은 넣지 않는다', async () => {
    const second = testSite('b', 'https://b.example.com/')
    const first = testSite('a', 'https://a.example.com/')
    sites = [first, second]
    expect(await transfer().exportList()).toEqual({ ok: true, value: 2 })
    const saved = JSON.parse(await readFile(file, 'utf8'))
    expect(saved).toMatchObject({ app: 'Site.Hub', version: 1 })
    expect(saved.sites.map((site: Site) => site.name)).toEqual([first.name, second.name])
    expect(Object.keys(saved.sites[0]).sort()).toEqual(
      ['autoOpen', 'color', 'env', 'favorite', 'name', 'notify', 'project', 'scope', 'url']
    )
  })

  test('고르기를 취소하면 null이다', async () => {
    picked = null
    expect(await transfer().exportList()).toEqual({ ok: true, value: null })
  })

  test('쓰지 못하면 이유를 알린다', async () => {
    picked = join(dir, 'missing', 'sites.json')
    expect((await transfer().exportList()).ok).toBe(false)
  })
})

describe('가져오기', () => {
  test('내보낸 파일을 빈 목록에 가져오면 같은 목록이 된다', async () => {
    const flags = { favorite: true, autoOpen: true, notify: true }
    sites = [{ ...testSite('a', 'https://a.example.com/'), ...flags }]
    await transfer().exportList()
    const [before] = sites
    sites = []
    expect(await transfer().importList()).toEqual({ ok: true, value: { imported: 1, failed: [] } })
    expect({ ...sites[0], id: before.id }).toEqual({ ...before, order: 0 })
  })

  test('이미 있는 사이트는 덮어쓰지 않고 건너뛴다', async () => {
    await write([entry('a')])
    await transfer().importList()
    const [kept] = sites
    await write([entry('a', { name: '다른 이름', url: 'https://a.example.com' }), entry('b')])
    expect(await transfer().importList()).toEqual({
      ok: true,
      value: { imported: 1, failed: [{ name: '다른 이름', reason: '이미 등록된 주소입니다.' }] }
    })
    expect(sites).toHaveLength(2)
    expect(sites[0]).toBe(kept)
  })

  test('같은 주소라도 환경이나 프로젝트가 다르면 다른 사이트다', async () => {
    await write([entry('a'), entry('a', { env: 'dev', project: 'ATLAS' })])
    await transfer().importList()
    expect(sites).toHaveLength(2)
  })

  test('운영 화면의 경고를 없애는 개발 항목은 넣지 않는다', async () => {
    const prod = testSite('p', 'https://p.example.com/app/')
    sites = [{ ...prod, env: 'prod', scope: '/app' }]
    const inside = { url: 'https://p.example.com/app/order/', scope: '/app/order', env: 'dev' }
    await write([entry('order', inside), entry('other', { env: 'dev' })])
    const result = await transfer().importList()
    expect(result).toMatchObject({
      ok: true,
      value: { imported: 1, failed: [{ name: 'order' }] }
    })
    expect(sites.map((site) => site.name)).toEqual([prod.name, 'other'])
  })

  test('자동으로 여는 사이트는 10개까지만 켠 채로 가져온다', async () => {
    await write(Array.from({ length: 12 }, (_, index) => entry(`s${index}`, { autoOpen: true })))
    await transfer().importList()
    expect(sites).toHaveLength(12)
    expect(sites.filter((site) => site.autoOpen).map((site) => site.name)).toEqual(
      Array.from({ length: 10 }, (_, index) => `s${index}`)
    )
  })

  test('잘못된 항목은 넣지 않고 이유를 모은다', async () => {
    await write([entry('a', { url: 'file:///c:/secret' }), 3, entry('b', { color: 'pink' })])
    const result = await transfer().importList()
    expect(result.ok && result.value?.imported).toBe(0)
    expect(result.ok && result.value?.failed).toHaveLength(3)
    expect(sites).toEqual([])
  })

  test('파일에 적힌 계정과 모르는 값은 버린다', async () => {
    await write([entry('a', { id: 'x', order: 9, password: 'secret', username: 'user01' })])
    await transfer().importList()
    expect(sites[0].id).toBe('new-0')
    expect(JSON.stringify(sites)).not.toContain('secret')
  })

  test.each([
    ['JSON이 아니면', 'not json'],
    ['다른 앱의 파일이면', '{"sites":[]}'],
    ['모르는 판이면', '{"app":"Site.Hub","version":2,"sites":[]}'],
    ['목록이 없으면', '{"app":"Site.Hub","version":1}']
  ])('%s 거부한다', async (_name, text) => {
    await writeFile(file, text)
    expect((await transfer().importList()).ok).toBe(false)
  })

  test('너무 큰 파일이나 항목이 너무 많은 파일은 거부한다', async () => {
    await writeFile(file, ' '.repeat(1_000_001))
    expect((await transfer().importList()).ok).toBe(false)
    await write(Array.from({ length: 501 }, (_, index) => entry(`s${index}`)))
    expect((await transfer().importList()).ok).toBe(false)
    expect(sites).toEqual([])
  })

  test('없는 파일은 이유를 알리고, 취소하면 null이다', async () => {
    expect((await transfer().importList()).ok).toBe(false)
    picked = null
    expect(await transfer().importList()).toEqual({ ok: true, value: null })
  })
})
