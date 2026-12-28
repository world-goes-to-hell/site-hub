import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { startFixture, type Fixture } from './fixtures/server'
import { launchApp } from './helpers'

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

type Place = Electron.Rectangle

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = (id: string, order: number, more: object = {}): object => {
    const place = { url: `${fixture.url}/${id}/`, scope: `/${id}`, project: null, env: 'common' }
    return { id, name: id, color: 'navy', order, ...flags, ...place, ...more }
  }
  const sites = [site('aaa', 0), site('bbb', 1), site('ccc', 2, { project: 'P', env: 'prod' })]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const shownPlace = (): Promise<Place | null> =>
  app.evaluate(({ BrowserWindow }) => {
    const shown = BrowserWindow.getAllWindows()[0].contentView.children.find((v) => v.getVisible())
    return shown ? shown.getBounds() : null
  })

const region = async (): Promise<Place> => (await shell.getByRole('main').boundingBox())!

/** 사이트 화면이 앱이 비워 둔 자리에 놓일 때까지 기다린다. */
const settled = (): Promise<void> =>
  expect
    .poll(async () => JSON.stringify(await shownPlace()) === JSON.stringify(await region()))
    .toBe(true)

/** act 뒤로 보이는 사이트 화면이 거쳐 간 자리. */
async function placesDuring(act: () => Promise<unknown>): Promise<Place[]> {
  await app.evaluate(({ BrowserWindow }) => {
    const { contentView } = BrowserWindow.getAllWindows()[0]
    const seen: Electron.Rectangle[] = []
    const record = (): void => {
      const shown = contentView.children.find((view) => view.getVisible())
      if (shown) seen.push(shown.getBounds())
    }
    // PC가 바쁘면 첫 타이머가 act보다 늦을 수 있어, 움직이기 전 자리를 먼저 남긴다.
    record()
    const timer = setInterval(record, 4)
    Object.assign(globalThis, { places: () => (clearInterval(timer), seen) })
  })
  await act()
  await shell.waitForTimeout(500)
  return app.evaluate(() => (globalThis as unknown as { places(): Electron.Rectangle[] }).places())
}

const open = async (id: string): Promise<void> => {
  await shell.evaluate((siteId) => window.hub.openSite(siteId), id)
  await settled()
}

test('목록을 접고 펴면 사이트 화면이 밀려 움직이고, 페이지는 한 번만 다시 배치된다', async () => {
  await open('aaa')
  const wide = await region()
  for (const name of ['목록 접기', '목록 펼치기']) {
    const places = await placesDuring(() => shell.getByRole('button', { name }).click())
    const xs = [...new Set(places.map(({ x }) => x))]
    expect(xs.length).toBeGreaterThan(4)
    expect([...xs].sort((a, b) => (name === '목록 접기' ? b - a : a - b))).toEqual(xs)
    expect(new Set(places.map(({ width }) => width)).size).toBe(2)
    await settled()
  }
  expect(await region()).toEqual(wide)
})

test('탭을 바꾸면 새 화면이 아래에서 올라와 제자리에 놓인다', async () => {
  await open('aaa')
  await open('bbb')
  const { y } = await region()
  const places = await placesDuring(() => shell.evaluate(() => window.hub.openSite('aaa')))
  expect(Math.max(...places.map((place) => place.y))).toBeGreaterThan(y)
  expect(places.at(-1)!.y).toBe(y)
})

test('움직이는 중에 바뀌어도 운영 경고 띠를 가리지 않는다', async () => {
  await open('aaa')
  const toggle = shell.locator('.sidebar > header button')
  await shell.evaluate(() => window.hub.openSite('ccc'))
  await toggle.click()
  await toggle.click()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 760))
  await expect(shell.getByRole('region', { name: '운영 환경 경고' })).toBeVisible()
  await settled()
  await shell.waitForTimeout(400)
  await settled()
})

test('창은 사이트 화면이 물러난 뒤 나타나고, 닫으면 사본을 남기지 않는다', async () => {
  await open('aaa')
  await shell.getByRole('button', { name: '설정' }).click()
  const dialog = shell.getByRole('dialog', { name: '설정' })
  await expect(dialog).toHaveCSS('opacity', '1')
  expect(await shownPlace()).toBeNull()
  await dialog.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(shell.locator('.exit-layer')).toHaveCount(0)
  await settled()
  await expect(shell.locator('.site-snapshot')).toHaveCount(0)
})

test('검색 창에서 다른 사이트를 열면 앞 사이트의 모습이 그 아래에 남지 않는다', async () => {
  await open('aaa')
  await shell.getByRole('button', { name: '설정' }).click()
  await expect(shell.locator('.site-snapshot')).toHaveCount(1)
  // 새 사이트가 활성인데 앞 사이트의 모습이 그려진 프레임을 센다.
  await shell.evaluate(() => {
    const seen = { switched: 0, mixed: 0 }
    const look = (): void => {
      const active = document.querySelector('.sidebar [aria-current=page]')?.textContent ?? ''
      if (active.includes('bbb')) {
        seen.switched += 1
        if (document.querySelector('.site-snapshot')) seen.mixed += 1
      }
      requestAnimationFrame(look)
    }
    look()
    Object.assign(window, { seen })
  })
  await shell.evaluate(() => window.hub.openSite('bbb'))
  await shell.waitForTimeout(300)
  const seen = await shell.evaluate(
    () => (window as unknown as { seen: { switched: number; mixed: number } }).seen
  )
  expect(seen.switched).toBeGreaterThan(0)
  expect(seen.mixed).toBe(0)
})

test('프로젝트를 접으면 안의 사이트가 숨고, 펴면 다시 보인다', async () => {
  const entry = shell.getByRole('complementary').getByRole('button', { name: 'ccc', exact: true })
  const toggle = shell.getByRole('button', { name: 'P', exact: true })
  await expect(entry).toBeVisible()
  await toggle.click()
  await expect(entry).toBeHidden()
  await toggle.click()
  await expect(entry).toBeVisible()
})
