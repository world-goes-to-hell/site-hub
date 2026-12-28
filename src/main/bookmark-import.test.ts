import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportTarget, SiteInput } from '../shared/types'
import { createBookmarkImporter } from './bookmark-import'
import { createSiteStore, type SiteStore } from './store/site-store'

const TARGET: ImportTarget = { project: 'ATLAS', env: 'dev' }
const URLS = {
  crm: 'https://a.kr/crm/main',
  mail: 'https://mail.kr/',
  wiki: 'https://wiki.kr/x.do'
}

let root: string
let store: SiteStore
let ordered: number

function importer(sites: Pick<SiteStore, 'list' | 'create'> = store) {
  const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
    ordered += 1
    return task()
  }
  return createBookmarkImporter({ localAppData: root, sites, inOrder })
}

async function writeBookmarks(entries: readonly (readonly [string, string])[]): Promise<void> {
  const profile = join(root, 'Google', 'Chrome', 'User Data', 'Default')
  await mkdir(profile, { recursive: true })
  const children = entries.map(([name, url]) => ({ type: 'url', name, url }))
  const roots = { bookmark_bar: { type: 'folder', name: '북마크바', children } }
  await writeFile(join(profile, 'Bookmarks'), JSON.stringify({ roots }))
}

function existing(url: string, env: SiteInput['env'] = 'prod'): SiteInput {
  const flags = { favorite: false, autoOpen: false, notify: false }
  return { name: '기존', url, scope: '', project: null, env, color: 'red', ...flags }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hub-import-'))
  store = await createSiteStore(join(root, 'data'))
  ordered = 0
  await writeBookmarks([
    ['CRM', URLS.crm],
    ['메일', URLS.mail],
    ['위키', URLS.wiki]
  ])
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

describe('북마크 목록', () => {
  it('등록한 주소에는 그 사이트의 환경을 표시한다', async () => {
    await store.create(existing('https://mail.kr'))
    const listed = await importer().list()
    expect(listed.ok && listed.value.items.map((item) => [item.name, item.registered])).toEqual([
      ['CRM', null],
      ['메일', 'prod'],
      ['위키', null]
    ])
  })

  it('읽지 못한 파일 수를 함께 알린다', async () => {
    const profile = join(root, 'Google', 'Chrome', 'User Data', 'Profile 1')
    await mkdir(profile, { recursive: true })
    await writeFile(join(profile, 'Bookmarks'), '{broken')
    const listed = await importer().list()
    expect(listed.ok && listed.value.unreadable).toBe(1)
  })

  it('폴더를 읽지 못하면 이유를 돌려준다', async () => {
    // NUL이 든 경로는 '없음'이 아닌 읽기 오류를 낸다.
    const broken = createBookmarkImporter({
      localAppData: join(root, 'a\0b'),
      sites: store,
      inOrder: (task) => task()
    })
    const listed = await broken.list()
    expect(listed).toEqual({ ok: false, reason: 'Chrome 북마크 파일을 읽지 못했습니다.' })
  })
})

describe('북마크 가져오기', () => {
  it('고른 항목만 직접 추가와 같은 기본값으로 등록한다', async () => {
    const report = await importer().importUrls([URLS.crm, URLS.wiki], TARGET)
    expect(report).toEqual({ ok: true, value: { imported: 2, failed: [] } })
    const defaults = { favorite: false, autoOpen: false, notify: false, color: 'navy' }
    expect(store.list()).toMatchObject([
      { name: 'CRM', url: URLS.crm, scope: '/crm', project: 'ATLAS', env: 'dev', ...defaults },
      { name: '위키', url: URLS.wiki, scope: '/', project: 'ATLAS', env: 'dev', ...defaults }
    ])
    expect(store.list()).toHaveLength(2)
    expect(ordered).toBe(1)
  })

  it('북마크에 없는 주소는 등록하지 않는다', async () => {
    const report = await importer().importUrls(['https://evil.kr/', URLS.mail], TARGET)
    expect(report).toEqual({
      ok: true,
      value: {
        imported: 1,
        failed: [{ name: 'https://evil.kr/', reason: 'Chrome 북마크에서 찾을 수 없습니다.' }]
      }
    })
    expect(store.list().map((site) => site.url)).toEqual([URLS.mail])
  })

  it('이미 등록한 주소는 다시 등록하지 않고, 같은 주소를 두 번 골라도 한 번만 등록한다', async () => {
    await store.create(existing(URLS.mail))
    const report = await importer().importUrls([URLS.mail, URLS.crm, URLS.crm], TARGET)
    expect(report).toEqual({
      ok: true,
      value: { imported: 1, failed: [{ name: '메일', reason: '이미 등록된 주소입니다.' }] }
    })
    expect(store.list().map((site) => site.url)).toEqual([URLS.mail, URLS.crm])
  })

  it('두 번 요청해도 겹쳐 등록하지 않는다', async () => {
    let tail: Promise<unknown> = Promise.resolve()
    const queued = createBookmarkImporter({
      localAppData: root,
      sites: store,
      inOrder: (task) => {
        const done = tail.then(task)
        tail = done
        return done
      }
    })
    await Promise.all([
      queued.importUrls([URLS.crm], TARGET),
      queued.importUrls([URLS.crm], TARGET)
    ])
    expect(store.list()).toHaveLength(1)
  })

  it('일부가 실패하면 실패한 항목과 이유를 알리고 나머지는 등록한다', async () => {
    const create = vi.fn<SiteStore['create']>((input) =>
      input.name === '메일'
        ? Promise.resolve({ ok: false, reason: '사이트 파일을 저장하지 못했습니다.' })
        : store.create(input)
    )
    const sites = { list: () => store.list(), create }
    const report = await importer(sites).importUrls([URLS.crm, URLS.mail, URLS.wiki], TARGET)
    expect(report).toEqual({
      ok: true,
      value: {
        imported: 2,
        failed: [{ name: '메일', reason: '사이트 파일을 저장하지 못했습니다.' }]
      }
    })
  })

  it('고른 것이 없으면 아무것도 하지 않는다', async () => {
    const report = await importer().importUrls([], TARGET)
    expect(report).toEqual({ ok: false, reason: '가져올 항목을 고르세요.' })
    expect(ordered).toBe(0)
  })
})
