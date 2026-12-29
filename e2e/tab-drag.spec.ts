import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { startFixture, type Fixture } from './fixtures/server'
import { clickIn, inSite, launchApp, pressIn, tryInSite } from './helpers'
import { emitDrag, moveToTab, natives, pointAt, popups, stubNatives } from './popup-helpers'

let userData: string
let fixture: Fixture
let app: ElectronApplication
let shell: Page

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const sites = ['one', 'two', 'three'].map((id, order) => {
    const place = { url: `${fixture.url}/${id}/`, scope: `/${id}`, project: 'ATLAS', env: 'dev' }
    return { id, name: id, color: 'navy', order, ...flags, ...place }
  })
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  // 시험 중에 실제 마우스가 창 위를 지나가면 단추를 놓은 것으로 보여 끌기가 끝난다.
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().forEach((window) => window.setIgnoreMouseEvents(true))
  )
  for (const id of ['one', 'two', 'three']) {
    await shell.evaluate((siteId) => window.hub.openSite(siteId), id)
    await expect.poll(() => tryInSite(app, url(id), 'document.readyState')).toBe('complete')
  }
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const url = (id: string): string => `${fixture.url}/${id}/`
const bar = (): Locator => shell.getByRole('navigation', { name: '열린 탭' })
const shownTabs = (): Promise<string[]> => bar().locator('[data-tab-id] .tab-open > .ellipsis:not(.tab-group)').allInnerTexts()
const state = () => shell.evaluate(() => window.hub.getState())
const activeSite = async (): Promise<string | null | undefined> => {
  const { tabs, activeTabId } = await state()
  return tabs.find(({ id }) => id === activeTabId)?.siteId
}
const torn = async (): Promise<string[]> => (await popups(app)).map((popup) => popup.url)

async function grab(name: string): Promise<{ x: number; y: number }> {
  const box = (await bar().locator('[data-tab-id]', { hasText: name }).boundingBox())!
  const at = { x: Math.round(box.x + 40), y: Math.round(box.y + box.height / 2) }
  await shell.mouse.move(at.x, at.y)
  await shell.mouse.down()
  return at
}

async function moveTo(x: number, y: number): Promise<void> {
  await pointAt(app, x, y)
  await shell.mouse.move(x, y, { steps: 8 })
}

test('탭 줄 안에서 끌면 순서가 바뀌고, 놓은 탭을 본다', async () => {
  const { y } = await grab('three')
  const first = (await bar().locator('[data-tab-id]').first().boundingBox())!
  await moveTo(first.x + 10, y)
  await shell.mouse.up()
  await expect.poll(shownTabs).toEqual(['three', 'one', 'two'])
  await expect.poll(activeSite).toBe('three')
  // 끌지 않고 누르면 그 탭을 본다.
  await bar().getByText('one', { exact: true }).click()
  await expect.poll(activeSite).toBe('one')
})

test('탭을 밖으로 끌면 새 창이 되고, 창을 탭 줄로 끌면 쓰던 내용 그대로 탭이 된다', async () => {
  await inSite(app, url('two'), "window.draft = '쓰던 글'; document.title = '둘째 화면'; true")
  await grab('two')
  await moveTo(500, 400)
  await expect.poll(torn).toEqual([url('two')])
  await moveTo(560, 460)
  await shell.mouse.up()
  await expect.poll(shownTabs).toEqual(['one', 'three'])
  expect((await popups(app))[0].title).toBe('둘째 화면')
  expect(await inSite(app, url('two'), '[window.draft, document.visibilityState].join()')).toBe('쓰던 글,visible')
  // 보고 있던 다른 탭은 그대로다.
  expect(await activeSite()).toBe('three')

  // 왼쪽 목록에서 다시 골라도 탭을 또 만들지 않는다.
  await shell.evaluate(() => window.hub.openSite('two'))
  expect((await state()).tabs).toHaveLength(3)
  expect(await torn()).toEqual([url('two')])

  const first = (await bar().locator('[data-tab-id]').first().boundingBox())!
  await pointAt(app, 500, 400)
  await emitDrag(app, 'will-move')
  await pointAt(app, Math.round(first.x + 10), 20)
  await emitDrag(app, 'will-move')
  await expect(bar().locator('.tab-drop')).toBeVisible()
  await emitDrag(app, 'moved')
  await expect.poll(torn).toEqual([])
  await expect.poll(shownTabs).toEqual(['two', 'one', 'three'])
  await expect.poll(activeSite).toBe('two')
  await expect(bar().locator('.tab-drop')).toHaveCount(0)
  await expect
    .poll(() => inSite(app, url('two'), '[window.draft, document.visibilityState].join()'))
    .toBe('쓰던 글,visible')
})

test('놓기 전에 탭 줄로 돌아가면 다시 탭이 된다', async () => {
  const { y } = await grab('three')
  await moveTo(500, 400)
  await expect.poll(torn).toEqual([url('three')])
  const first = (await bar().locator('[data-tab-id]').first().boundingBox())!
  await moveTo(first.x + 10, y)
  await expect.poll(torn).toEqual([])
  await shell.mouse.up()
  await expect.poll(shownTabs).toEqual(['three', 'one', 'two'])
  await expect.poll(activeSite).toBe('three')
})

test('떼어 낸 창의 단축키는 그 창에만 듣고, 닫으면 탭도 닫힌다', async () => {
  await grab('two')
  await moveTo(500, 400)
  await shell.mouse.up()
  await expect.poll(torn).toEqual([url('two')])
  await pressIn(app, url('two'), 'W', ['control'])
  await expect.poll(torn).toEqual([])
  expect((await state()).tabs.map(({ siteId }) => siteId)).toEqual(['one', 'three'])
  // 떼었다 넣은 뒤에는 탭의 단축키다.
  await grab('three')
  await moveTo(500, 400)
  await shell.mouse.up()
  await moveToTab(app)
  await expect.poll(shownTabs).toEqual(['one', 'three'])
  await pressIn(app, url('three'), 'W', ['control'])
  await expect.poll(shownTabs).toEqual(['one'])
})

test('탭 줄에 겹쳐 있던 창은 벗어났다가 들어와야 탭이 된다', async () => {
  await grab('two')
  await moveTo(500, 400)
  await shell.mouse.up()
  await expect.poll(torn).toEqual([url('two')])
  await pointAt(app, 700, 20)
  await emitDrag(app, 'will-move')
  await emitDrag(app, 'moved')
  await shell.waitForTimeout(300)
  expect(await torn()).toEqual([url('two')])
  await moveToTab(app)
  await expect.poll(torn).toEqual([])
})

test('나란히 놓은 탭을 떼어 내도 보고 있던 다른 탭은 그대로다', async () => {
  const { tabs } = await state()
  const [one, two] = tabs
  await shell.evaluate((id) => window.hub.activateTab(id), one.id)
  await shell.evaluate((id) => window.hub.openSplit({ kind: 'tab', id }), two.id)
  await shell.evaluate((id) => window.hub.activateTab(id), tabs[2].id)
  await grab('two')
  await moveTo(500, 400)
  await shell.mouse.up()
  await expect.poll(torn).toEqual([url('two')])
  expect(await activeSite()).toBe('three')
  expect((await state()).split).toBeNull()
})

test('앱을 끄다가 머무르기를 고르면 떼어 낸 창이 남는다', async () => {
  await stubNatives(app)
  await grab('two')
  await moveTo(500, 400)
  await shell.mouse.up()
  await expect.poll(torn).toEqual([url('two')])
  await bar().getByText('three', { exact: true }).click()
  await clickIn(app, url('three'), 'h1')
  await inSite(app, url('three'), "addEventListener('beforeunload', (e) => e.preventDefault()); true")
  await app.evaluate(({ app }) => app.quit())
  await expect.poll(async () => (await natives(app)).asked.length).toBe(1)
  await shell.waitForTimeout(500)
  expect(await torn()).toEqual([url('two')])
  expect((await state()).tabs).toHaveLength(3)
  // 정리하며 앱을 닫을 때는 나가기를 고른다.
  await stubNatives(app, 1)
})

test('떼어 낸 창이 있어도 앱이 끝난다', async () => {
  await grab('two')
  await moveTo(500, 400)
  await shell.mouse.up()
  await expect.poll(torn).toEqual([url('two')])
  const ended = app.waitForEvent('close', { timeout: 10_000 })
  await app.evaluate(({ app }) => app.quit()).catch(() => undefined)
  await ended
})
