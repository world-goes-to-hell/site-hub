import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { AppState, TabState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp, pressIn, tryInSite } from './helpers'

let fixture: Fixture
let outside: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const urlOf = (id: string): string => `${fixture.url}/${id}/`

test.beforeEach(async () => {
  fixture = await startFixture(0)
  outside = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const sites = ['one', 'two'].map((id, order) => {
    const place = { url: urlOf(id), scope: `/${id}`, project: 'ATLAS', env: 'dev' }
    return { id, name: id, color: 'navy', order, ...flags, ...place }
  })
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정' })).toBeVisible()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await Promise.all([fixture.close(), outside.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const activeSite = async (): Promise<string | null | undefined> => {
  const { tabs, activeTabId } = await state()
  return activeTabId === null ? null : tabs.find((tab: TabState) => tab.id === activeTabId)?.siteId
}
const tabSites = async (): Promise<(string | null)[]> => (await state()).tabs.map((tab: TabState) => tab.siteId)
const address = (): Locator => shell.getByRole('textbox', { name: /현재 주소|사이트 검색 또는 주소 입력/ })
const sidebar = (): Locator => shell.getByRole('complementary')

const ready = (url: string): Promise<void> =>
  expect.poll(() => tryInSite(app, url, 'document.readyState')).toBe('complete')

async function open(id: string): Promise<void> {
  await shell.evaluate((siteId) => window.hub.openSite(siteId), id)
  await ready(urlOf(id))
}

const press = (id: string, key: string, ...modifiers: ('control' | 'shift' | 'alt')[]): Promise<void> =>
  pressIn(app, urlOf(id), key, modifiers)

test('사이트 화면에서 누른 키로 탭을 고르고 옮긴다', async () => {
  await open('one')
  await open('two')
  await press('two', 'Tab', 'control')
  await expect.poll(activeSite).toBeNull()
  await pressIn(app, null, 'Tab', ['control'])
  await expect.poll(activeSite).toBe('one')
  await press('one', '3', 'control')
  await expect.poll(activeSite).toBe('two')
  await press('two', 'PageUp', 'control', 'shift')
  await expect.poll(tabSites).toEqual(['two', 'one'])
})

test('새 탭과 주소 입력칸을 키로 연다', async () => {
  await open('one')
  await press('one', 'L', 'control')
  await expect(address()).toBeFocused()
  await press('one', 'T', 'control')
  await expect.poll(activeSite).toBeNull()
  await expect(address()).toBeFocused()
  await expect(shell.getByRole('button', { name: '새 탭 닫기' })).toBeVisible()
})

test('내려받기, 화면 바로 가기, 목록 접기, 페이지에서 찾기를 키로 연다', async () => {
  await open('one')
  await press('one', 'B', 'control', 'shift')
  await expect(sidebar()).toHaveAttribute('data-collapsed', 'true')
  await press('one', 'F3')
  await expect(shell.getByRole('search', { name: '페이지에서 찾기' })).toBeVisible()
  await press('one', 'J', 'control')
  await expect(shell.getByRole('dialog', { name: '내려받기' })).toBeVisible()
  await shell.keyboard.press('Escape')
  await press('one', 'D', 'control')
  await expect(shell.getByRole('dialog', { name: '화면 바로 가기 저장' })).toBeVisible()
})

test('페이지가 자기 단축키로 쓴 키는 앱이 하지 않는다', async () => {
  await open('one')
  const use = `addEventListener('keydown', (event) => {
    if (event.code === 'KeyJ') { event.preventDefault(); document.title = 'used' }
  })`
  await inSite(app, urlOf('one'), use)
  await press('one', 'J', 'control')
  await expect.poll(() => inSite(app, urlOf('one'), 'document.title')).toBe('used')
  // 앱이 하는 다른 키가 처리된 뒤에도 창이 뜨지 않았는지 본다.
  await press('one', 'B', 'control', 'shift')
  await expect(sidebar()).toHaveAttribute('data-collapsed', 'true')
  await expect(shell.getByRole('dialog')).toHaveCount(0)
})

test('임시 탭에서도 뒤로 가고, 등록 화면을 주소가 채워진 채로 연다', async () => {
  const temp = `${outside.url}/temp/`
  await shell.evaluate((url) => window.hub.submitAddress(url), temp)
  await ready(temp)
  // 스크립트로 옮기면 Chromium이 뒤로 갈 때 앞 기록을 건너뛰므로, 앱이 직접 연다.
  await app.evaluate(({ webContents }, [from, to]) => {
    void webContents.getAllWebContents().find((c) => c.getURL() === from)?.loadURL(to)
  }, [temp, `${temp}next`] as const)
  await ready(`${temp}next`)
  expect(await inSite(app, `${temp}next`, 'typeof window.siteHub')).toBe('undefined')
  await pressIn(app, `${temp}next`, 'Left', ['alt'])
  await expect.poll(async () => (await state()).tabs[0]?.url).toBe(temp)
  await ready(temp)
  await pressIn(app, temp, 'D', ['control'])
  const dialog = shell.getByRole('dialog', { name: '사이트 추가' })
  await expect(dialog.getByLabel('주소')).toHaveValue(temp)
})
