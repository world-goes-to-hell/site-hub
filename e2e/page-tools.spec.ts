import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp, pressIn } from './helpers'

let fixture: Fixture
let outside: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const url = (): string => `${fixture.url}/aaa/`

async function start(): Promise<void> {
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정' })).toBeVisible()
  await shell.evaluate(() => window.hub.openSite('a'))
  await expect.poll(() => inSite(app, url(), 'document.readyState').catch(() => '')).toBe('complete')
}

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const zoom = async (): Promise<number | undefined> => (await state()).tabs[0]?.zoom

test.beforeEach(async () => {
  fixture = await startFixture(0)
  outside = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = { id: 'a', name: 'a', url: url(), scope: '', project: null, env: 'common', color: 'navy', order: 0 }
  await writeFile(join(userData, 'sites.json'), JSON.stringify([{ ...site, ...flags }]))
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await Promise.all([fixture.close(), outside.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('배율을 바꾸면 주소창에 보이고, 다시 켜도 그대로이며, 눌러서 되돌린다', async () => {
  await start()
  await pressIn(app, url(), '=', ['control'])
  await pressIn(app, url(), '=', ['control'])
  await expect.poll(zoom).toBe(125)
  const saved = async (): Promise<unknown> =>
    JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8')).zoom
  await expect.poll(() => saved().catch(() => null)).toEqual({ a: 1.25 })

  await app.close()
  await start()
  await expect.poll(zoom).toBe(125)
  await shell.getByRole('button', { name: '화면 배율 125%, 100%로 되돌리기' }).click()
  await expect.poll(zoom).toBe(100)
  await expect(shell.locator('.zoom-chip')).toHaveCount(0)
  await expect.poll(saved).toEqual({})
})

test('Ctrl+F로 찾고, Enter로 다음으로 가고, Esc로 닫는다', async () => {
  await start()
  await inSite(app, url(), "document.body.innerHTML = '<p>사과</p><p>배</p><p>사과</p>'; true")
  await pressIn(app, url(), 'F', ['control'])
  const input = shell.getByRole('textbox', { name: '찾을 글자' })
  await expect(input).toBeFocused()
  await input.fill('사과')
  const status = shell.locator('.find-bar [role=status]')
  await expect(status).toHaveText('1 / 2')
  await input.press('Enter')
  await expect(status).toHaveText('2 / 2')
  await input.press('Shift+Enter')
  await expect(status).toHaveText('1 / 2')
  await input.fill('수박')
  await expect(status).toHaveText('찾는 글자가 없습니다')
  await input.press('Escape')
  await expect(input).toHaveCount(0)
  await expect.poll(() => inSite(app, url(), 'document.hasFocus()')).toBe(true)
})

test('F12로 개발자 도구를 열고 닫는다', async () => {
  await start()
  const opened = (): Promise<boolean> =>
    app.evaluate(
      ({ webContents }, target) =>
        webContents.getAllWebContents().some((c) => c.getURL() === target && c.isDevToolsOpened()),
      url()
    )
  await pressIn(app, url(), 'F12')
  await expect.poll(opened).toBe(true)
  await pressIn(app, url(), 'F12')
  await expect.poll(opened).toBe(false)
})

test('오른쪽 클릭 메뉴에서 다른 곳의 링크를 새 탭으로 연다', async () => {
  await start()
  // 메뉴는 화면 밖의 창이라 누를 수 없다. 뜨는 메뉴를 받아 두고 항목을 직접 고른다.
  await app.evaluate(({ Menu }) => {
    Menu.prototype.popup = function (this: Electron.Menu) {
      Object.assign(globalThis, { shownMenu: this })
    }
  })
  const link = `${outside.url}/elsewhere/`
  await inSite(app, url(), `document.body.innerHTML = '<a href="${link}" style="position:fixed;inset:0">링크</a>'; true`)
  await app.evaluate(({ webContents }, target) => {
    const contents = webContents.getAllWebContents().find((c) => c.getURL() === target)
    for (const type of ['mouseDown', 'mouseUp'] as const) {
      contents?.sendInputEvent({ type, x: 60, y: 60, button: 'right', clickCount: 1 })
    }
  }, url())
  const labels = (): Promise<string[]> =>
    app.evaluate(() => {
      const { shownMenu } = globalThis as unknown as { shownMenu?: Electron.Menu }
      return shownMenu?.items.map((item) => item.label).filter(Boolean) ?? []
    })
  await expect.poll(labels).toEqual(['새 탭으로 열기', '링크 주소 복사', '요소 검사'])
  await app.evaluate(() => (globalThis as unknown as { shownMenu: Electron.Menu }).shownMenu.items[0].click())
  await expect.poll(async () => (await state()).tabs.map((tab) => tab.url)).toEqual([url(), link])
})
