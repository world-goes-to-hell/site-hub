import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp, pressIn, tryInSite } from './helpers'

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const urlOf = (id: string): string => `${fixture.url}/${id}/`

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = (id: string, order: number, more: object = {}): object => {
    const place = { url: urlOf(id), scope: `/${id}`, project: null, env: 'common' }
    return { id, name: id, color: 'navy', order, ...flags, ...place, ...more }
  }
  const sites = [
    site('mail', 0),
    site('board', 1),
    site('atlas', 2, { project: 'ATLAS', env: 'dev' })
  ]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(home()).toBeVisible()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const home = (): Locator => shell.getByRole('heading', { name: '홈', exact: true })
const tabs = (): Locator => shell.getByRole('navigation', { name: '열린 탭' })
const sidebar = (): Locator => shell.getByRole('complementary')
const address = (): Locator =>
  shell.getByRole('textbox', { name: '사이트 검색 또는 주소 입력' })
const entry = (name: string): Locator => sidebar().getByRole('button', { name, exact: true })
const newTab = (): Locator => tabs().getByRole('button', { name: '새 탭', exact: true })
const add = (): Locator => tabs().getByRole('button', { name: '새 탭 추가' })

const tabSites = async (): Promise<(string | null)[]> =>
  (await shell.evaluate(() => window.hub.getState())).tabs.map((tab: AppState['tabs'][number]) => tab.siteId)

/** 왼쪽 목록에서 열고 화면이 뜰 때까지 기다린다. */
async function openFromList(name: string, id: string): Promise<void> {
  await entry(name).click()
  await expect.poll(() => tryInSite(app, urlOf(id), 'document.readyState')).toBe('complete')
}

test('공통 업무 사이트는 탭이 생기지 않고, 옮겨 갔다 와도 화면이 남는다', async () => {
  await openFromList('mail', 'mail')
  await expect(tabs().getByText('mail')).toHaveCount(0)
  await expect(entry('mail')).toHaveAttribute('aria-current', 'page')
  await inSite(app, urlOf('mail'), 'window.marker = 1')

  await openFromList('atlas', 'atlas')
  await expect(tabs().getByText('ATLAS', { exact: true })).toBeVisible()
  await expect(tabs().getByText('atlas', { exact: true })).toBeVisible()
  await entry('mail').click()
  expect(await inSite(app, urlOf('mail'), 'window.marker ?? null')).toBe(1)
  expect(await tabSites()).toEqual(['mail', 'atlas'])
})

test('환경이 있는 탭은 사이트 아이콘을 보이고 환경을 탭의 색으로 알린다', async () => {
  await openFromList('atlas', 'atlas')
  await expect(tabs().locator('.tab[data-active=true] .site-icon')).toHaveCount(1)
  await expect(tabs().locator('.tab[data-active=true]')).toHaveClass(/env-dev/)
  await expect(tabs().locator('.tab[data-active=true] .env-badge')).toHaveCount(0)
})

test('왼쪽 목록의 가운데 클릭과 Ctrl+W로 공통 업무 사이트를 닫으면 홈이다', async () => {
  await openFromList('atlas', 'atlas')
  await openFromList('mail', 'mail')
  await entry('mail').click({ button: 'middle' })
  await expect.poll(tabSites).toEqual(['atlas'])
  await expect(home()).toBeVisible()

  await openFromList('board', 'board')
  await pressIn(app, urlOf('board'), 'W', ['control'])
  await expect.poll(tabSites).toEqual(['atlas'])
  await expect(home()).toBeVisible()
  await expect(sidebar().locator('.site-entry[data-open=true]')).toHaveCount(0)
})

test('+ 버튼은 주소 입력칸에 초점이 있는 새 탭을 만든다', async () => {
  await openFromList('atlas', 'atlas')
  await add().click()
  await expect(home()).toBeVisible()
  await expect(newTab()).toHaveAttribute('aria-current', 'page')
  await expect(address()).toBeFocused()
  await add().click()
  await expect(newTab()).toHaveCount(1)
  await expect(address()).toBeFocused()

  const url = `${fixture.url}/other/`
  await address().fill(url)
  await address().press('Enter')
  await expect(newTab()).toHaveCount(0)
  await expect.poll(tabSites).toEqual(['atlas', null])
})

test('새 탭은 다른 탭으로 옮겨도 남고, ×와 Ctrl+W로 닫는다', async () => {
  await openFromList('atlas', 'atlas')
  await add().click()
  await tabs().getByText('atlas', { exact: true }).click()
  await expect(newTab()).toHaveCount(1)
  await newTab().click()
  await expect(home()).toBeVisible()
  await pressIn(app, null, 'W', ['control'])
  await expect(newTab()).toHaveCount(0)
  expect(await tabSites()).toEqual(['atlas'])

  await add().click()
  await tabs().getByRole('button', { name: '새 탭 닫기' }).click()
  await expect(newTab()).toHaveCount(0)
})

test('새 탭에서 공통 업무 사이트를 고르면 새 탭이 사라진다', async () => {
  await add().click()
  await openFromList('mail', 'mail')
  await expect(newTab()).toHaveCount(0)
  await expect(tabs().getByText('mail')).toHaveCount(0)
})
