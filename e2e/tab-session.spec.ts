import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp, pressIn } from './helpers'

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const url = (path: string): string => `${fixture.url}/${path}/`

function site(id: string, order: number): object {
  const flags = { favorite: false, notify: false, autoOpen: false }
  const place = { url: url(id), scope: `/${id}`, project: 'ATLAS', env: 'dev', color: 'navy', order }
  return { id, name: id, ...place, ...flags }
}

async function start(): Promise<void> {
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정' })).toBeVisible()
}

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const tabs = async (): Promise<readonly (readonly [string | null, string, boolean])[]> => {
  const { tabs, activeTabId } = await state()
  return tabs.map(({ id, siteId, url }) => [siteId, url, id === activeTabId] as const)
}

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  await writeFile(join(userData, 'sites.json'), JSON.stringify([site('aaa', 0), site('bbb', 1)]))
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('앱을 껐다 켜면 열어 둔 탭과 보던 탭이 되살아난다', async () => {
  await start()
  await shell.evaluate(() => window.hub.openSite('aaa'))
  await shell.evaluate(() => window.hub.openSite('bbb'))
  await shell.evaluate((target) => window.hub.submitAddress(target), url('ccc'))
  await shell.evaluate((target) => window.hub.openSite('aaa', target), `${url('aaa')}page/`)
  const before = [
    ['aaa', `${url('aaa')}page/`, true],
    ['bbb', url('bbb'), false],
    [null, url('ccc'), false]
  ]
  await expect.poll(tabs).toEqual(before)
  await app.close()
  await start()
  await expect.poll(tabs).toEqual(before)
  await expect.poll(() => inSite(app, `${url('aaa')}page/`, 'document.title').catch(() => '')).toBe('시험 화면')
})

test('Ctrl+Shift+T로 닫은 순서의 반대로 다시 열고, 이미 열린 사이트는 건너뛴다', async () => {
  await start()
  await shell.evaluate(() => window.hub.openSite('aaa'))
  await shell.evaluate((target) => window.hub.submitAddress(target), url('ccc'))
  await shell.evaluate(() => window.hub.openSite('bbb'))
  await expect.poll(async () => (await state()).tabs.every((tab) => !tab.loading)).toBe(true)
  for (const target of ['ccc', 'aaa', 'bbb']) {
    const tab = (await state()).tabs.find((open) => open.url === url(target))
    await shell.evaluate((id) => window.hub.closeTab(id), tab!.id)
  }
  await expect.poll(async () => (await tabs()).length).toBe(0)
  await shell.evaluate(() => window.hub.openSite('bbb'))
  const reopen = (): Promise<void> => pressIn(app, null, 'T', ['control', 'shift'])
  await reopen()
  await expect.poll(tabs).toEqual([['bbb', url('bbb'), false], ['aaa', url('aaa'), true]])
  await reopen()
  await expect.poll(async () => (await tabs()).at(-1)).toEqual([null, url('ccc'), true])
  await reopen()
  expect(await tabs()).toHaveLength(3)
})
