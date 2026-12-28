import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import type { SiteInput } from '../src/shared/types'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp } from './helpers'

let first: Fixture
let second: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

async function start(): Promise<void> {
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await shell.waitForFunction(() => 'hub' in window)
}

test.beforeEach(async () => {
  first = await startFixture(0)
  second = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  await start()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await Promise.all([first.close(), second.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

function siteInput(url: string, overrides: Partial<SiteInput> = {}): SiteInput {
  return {
    name: url,
    url,
    scope: '',
    project: null,
    env: 'common',
    favorite: false,
    color: 'navy',
    autoOpen: false,
    notify: false,
    ...overrides
  }
}

async function addSite(url: string, overrides?: Partial<SiteInput>): Promise<string> {
  const created = await shell.evaluate(
    (input) => window.hub.createSite(input),
    siteInput(url, overrides)
  )
  if (!created.ok) throw new Error(created.reason)
  return created.value.id
}

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const open = (id: string, url?: string): Promise<void> =>
  shell.evaluate(([siteId, to]) => window.hub.openSite(siteId!, to), [id, url] as const)

/** 화면에 남은 값이 아니라 지금 쿠키로 서버에 다시 물은 값이다. */
async function whoIs(url: string): Promise<string> {
  const js = `fetch(${JSON.stringify(url)}).then((r) => r.text()).then((html) =>
    new DOMParser().parseFromString(html, 'text/html').getElementById('who').textContent)`
  await expect.poll(() => inSite(app, url, 'document.readyState').catch(() => null)).toBe('complete')
  return inSite<string>(app, url, js)
}

async function login(id: string, url: string, user: string): Promise<void> {
  await open(id, `${url}login`)
  const hasForm = "document.querySelector('form') !== null"
  await expect.poll(() => inSite(app, `${url}login`, hasForm).catch(() => false)).toBe(true)
  await inSite(
    app,
    `${url}login`,
    `document.querySelector('[name=id]').value = ${JSON.stringify(user)};
     document.querySelector('[name=pw]').value = 'pw';
     setTimeout(() => document.querySelector('form').requestSubmit()); true`
  )
  const shown = "document.getElementById('who')?.textContent"
  await expect.poll(() => inSite(app, url, shown).catch(() => null)).toBe(user)
}

test('포트와 경로가 다른 사이트는 로그인이 섞이지 않는다', async () => {
  const [A, B, C] = [`${first.url}/aaa/`, `${first.url}/bbb/`, `${second.url}/`]
  await login(await addSite(A), A, 'userA')
  await login(await addSite(B), B, 'userB')
  await login(await addSite(C), C, 'userC')
  expect(await whoIs(A)).toBe('userA')
  expect(await whoIs(B)).toBe('userB')
  expect(await whoIs(C)).toBe('userC')
})

test('재시작해도 사이트 목록과 로그인이 남는다', async () => {
  const A = `${first.url}/aaa/`
  const id = await addSite(A)
  await login(id, A, 'userA')
  await app.close()
  await start()
  expect((await state()).sites.map((site) => site.id)).toEqual([id])
  await open(id)
  expect(await whoIs(A)).toBe('userA')
})

test('탭을 닫았다 다시 열어도 로그인 상태다', async () => {
  const A = `${first.url}/aaa/`
  const id = await addSite(A)
  await login(id, A, 'userA')
  const tabId = (await state()).tabs[0].id
  await shell.evaluate((tab) => window.hub.closeTab(tab), tabId)
  expect(await state()).toMatchObject({ tabs: [], activeTabId: null })
  await expect(inSite(app, A, '1')).rejects.toThrow('열린 화면이 없습니다')
  await open(id)
  expect(await whoIs(A)).toBe('userA')
})

test('사이트를 지우고 같은 주소를 다시 등록하면 guest다', async () => {
  const A = `${first.url}/aaa/`
  const id = await addSite(A)
  await login(id, A, 'userA')
  expect(await shell.evaluate((site) => window.hub.deleteSite(site), id)).toMatchObject({ ok: true })
  expect(await state()).toMatchObject({ sites: [], tabs: [], activeTabId: null })
  const cookies = (partition: string): Promise<number> =>
    app.evaluate(
      async ({ session }, name) => (await session.fromPartition(name).cookies.get({})).length,
      partition
    )
  expect(await cookies(`persist:site-${id}`)).toBe(0)
  await open(await addSite(A))
  expect(await whoIs(A)).toBe('guest')
})

test('origin을 바꾸면 계정과 로그인을 지우고, 유지를 고르면 남긴다', async () => {
  const A = `${first.url}/aaa/`
  const ids = [await addSite(A), await addSite(A)]
  await login(ids[0], A, 'userA')
  await app.close()
  const accounts = ids.map((siteId) => ({
    id: `acc-${siteId}`,
    siteId,
    label: 'u',
    username: 'u',
    secret: 'c2VjcmV0'
  }))
  const file = join(userData, 'accounts.json')
  await writeFile(file, JSON.stringify(accounts))
  await start()
  const update = (id: string, keepAccounts?: boolean): Promise<{ ok: boolean }> =>
    shell.evaluate(
      ([siteId, input, keep]) =>
        window.hub.updateSite(siteId, input, keep === undefined ? undefined : { keepAccounts: keep }),
      [id, siteInput(`${second.url}/aaa/`), keepAccounts] as const
    )
  expect(await update(ids[0])).toMatchObject({ ok: true })
  expect(await update(ids[1], true)).toMatchObject({ ok: true })
  const left = JSON.parse(await readFile(file, 'utf8')) as { siteId: string }[]
  expect(left.map((account) => account.siteId)).toEqual([ids[1]])
  await open(ids[0])
  // 쿠키는 포트를 구분하지 않으므로, 지우지 않았으면 여기서 userA가 보인다.
  expect(await whoIs(`${second.url}/aaa/`)).toBe('guest')
})

test('오버레이를 열면 활성 view가 숨는다', async () => {
  const visible = (): Promise<boolean[]> =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.map((view) => view.getVisible())
    )
  const overlay = (value: boolean): Promise<void> =>
    shell.evaluate((isOpen) => window.hub.setOverlayOpen(isOpen), value)
  await open(await addSite(`${first.url}/aaa/`))
  await open(await addSite(`${first.url}/bbb/`))
  expect(await visible()).toEqual([false, true])
  await overlay(true)
  expect(await visible()).toEqual([false, false])
  await overlay(false)
  expect(await visible()).toEqual([false, true])
  await shell.evaluate(() => window.hub.activateTab(null))
  expect(await visible()).toEqual([false, false])
})
