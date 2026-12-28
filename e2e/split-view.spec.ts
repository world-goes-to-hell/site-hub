import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp } from './helpers'

interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const url = (path: string): string => `${fixture.url}/${path}/`

function site(id: string, env: string, order: number): object {
  const flags = { favorite: false, notify: false, autoOpen: false }
  const place = { url: url(id), scope: `/${id}`, project: 'ATLAS', env, color: 'navy', order }
  return { id, name: '홈페이지', ...place, ...flags }
}

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const activeSite = async (): Promise<string | null | undefined> => {
  const { tabs, activeTabId } = await state()
  return tabs.find(({ id }) => id === activeTabId)?.siteId
}

/** 보이는 사이트 화면의 자리. 숨어 있으면 null이다. */
function placeOf(path: string): Promise<Box | null> {
  return app.evaluate(({ BrowserWindow }, prefix) => {
    const views = BrowserWindow.getAllWindows()[0].contentView.children as Electron.WebContentsView[]
    const view = views.find((each) => each.webContents?.getURL().startsWith(prefix))
    return view?.getVisible() ? view.getBounds() : null
  }, url(path))
}

const paneBoxes = (): Promise<Box[]> =>
  shell.locator('.pane-body').evaluateAll((panes) =>
    panes.map((pane) => {
      const { x, y, width, height } = pane.getBoundingClientRect()
      return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
    })
  )

/** 두 사이트 화면이 각자의 칸에 놓였는지 본다. 반올림 차이 1px은 넘어간다. */
async function expectInPanes(left: string, right: string): Promise<void> {
  await expect
    .poll(async () => {
      const [boxes, views] = [await paneBoxes(), [await placeOf(left), await placeOf(right)]]
      if (boxes.length !== 2) return '칸이 없음'
      const isOff = boxes.some((box, index) =>
        (['x', 'y', 'width', 'height'] as const).some(
          (key) => Math.abs(box[key] - (views[index]?.[key] ?? -999)) > 1
        )
      )
      return isOff ? JSON.stringify({ boxes, views }) : 'ok'
    })
    .toBe('ok')
}

async function openBoth(): Promise<void> {
  await shell.evaluate(() => window.hub.openSite('prod'))
  await shell.getByRole('button', { name: '개발과 나란히 보기' }).click()
  await expectInPanes('dev', 'prod')
}

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const sites = [site('dev', 'dev', 0), site('prod', 'prod', 1)]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정' })).toBeVisible()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('운영에서 누르면 개발은 왼쪽, 운영은 오른쪽에 놓이고 경고는 운영 쪽에만 있다', async () => {
  await openBoth()
  const warning = shell.getByRole('region', { name: '운영 환경 경고' })
  await expect(warning).toHaveCount(1)
  await expect(shell.locator('.pane').nth(1).locator('.prod-banner')).toHaveCount(1)
  // 다른 칸을 누르면 주소창이 그 탭을 따라간다.
  expect(await activeSite()).toBe('prod')
  await app.evaluate(({ webContents }, prefix) => {
    const pane = webContents.getAllWebContents().find((each) => each.getURL().startsWith(prefix))
    pane?.sendInputEvent({ type: 'mouseDown', x: 200, y: 300, button: 'left', clickCount: 1 })
    pane?.sendInputEvent({ type: 'mouseUp', x: 200, y: 300, button: 'left', clickCount: 1 })
  }, url('dev'))
  await expect.poll(activeSite).toBe('dev')
  await expectInPanes('dev', 'prod')
})

test('가운데를 끌면 너비가 바뀌고, 창을 열면 두 화면이 물러났다가 돌아온다', async () => {
  await openBoth()
  const before = (await placeOf('dev'))!.width
  const divider = (await shell.locator('.split-divider').boundingBox())!
  await shell.mouse.move(divider.x + 3, divider.y + 200)
  await shell.mouse.down()
  await shell.mouse.move(divider.x + 153, divider.y + 200, { steps: 5 })
  await shell.mouse.up()
  await expect.poll(async () => (await placeOf('dev'))!.width).toBeGreaterThan(before + 130)
  await expectInPanes('dev', 'prod')
  await shell.getByRole('button', { name: '설정' }).click()
  await expect.poll(async () => [await placeOf('dev'), await placeOf('prod')]).toEqual([null, null])
  await expect(shell.locator('.pane-body .site-snapshot')).toHaveCount(2)
  await shell.keyboard.press('Escape')
  await expectInPanes('dev', 'prod')
})

test('다른 탭에 다녀와도 나란히 있고, 한쪽을 닫거나 하나만 보면 끝난다', async () => {
  await openBoth()
  await shell.getByRole('button', { name: '홈', exact: true }).click()
  await expect.poll(async () => [await placeOf('dev'), await placeOf('prod')]).toEqual([null, null])
  await shell.evaluate(() => window.hub.openSite('dev'))
  await expectInPanes('dev', 'prod')
  await shell.locator('.pane').first().getByText('이 화면만 보기').click()
  await expect(shell.locator('.pane')).toHaveCount(0)
  await expect.poll(async () => [(await placeOf('dev')) !== null, await placeOf('prod')]).toEqual([true, null])

  await shell.getByRole('button', { name: '나란히 보기' }).click()
  await shell.getByRole('menuitem').first().click()
  await expectInPanes('dev', 'prod')
  const { tabs } = await state()
  await shell.evaluate((id) => window.hub.closeTab(id), tabs.find(({ siteId }) => siteId === 'dev')!.id)
  await expect.poll(activeSite).toBe('prod')
  await expect(shell.locator('.pane')).toHaveCount(0)
  await expect.poll(async () => (await placeOf('prod'))?.width).toBeGreaterThan(700)
  expect(await inSite(app, url('prod'), 'document.readyState')).toBe('complete')
})

test('짝을 바꾸면 앞서 나란히 놓았던 탭이 원래 너비로 돌아온다', async () => {
  await openBoth()
  await shell.evaluate((target) => window.hub.submitAddress(target), url('other'))
  await expect.poll(async () => (await placeOf('other'))?.width).toBeGreaterThan(700)
  const prod = (await state()).tabs.find(({ siteId }) => siteId === 'prod')!
  await shell.evaluate((id) => window.hub.openSplit({ kind: 'tab', id }), prod.id)
  await expect(shell.locator('.pane')).toHaveCount(2)
  const width = await app.evaluate(({ BrowserWindow }, prefix) => {
    const views = BrowserWindow.getAllWindows()[0].contentView.children as Electron.WebContentsView[]
    return views.find((each) => each.webContents?.getURL().startsWith(prefix))?.getBounds().width
  }, url('dev'))
  expect(width).toBeGreaterThan(700)
})
