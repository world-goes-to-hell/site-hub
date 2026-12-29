import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp, pressIn } from './helpers'

const WARNING = '운영 환경입니다. 데이터 변경에 주의하세요.'

let dev: Fixture
let prod: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

async function start(): Promise<void> {
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
}

test.beforeEach(async () => {
  dev = await startFixture(0)
  prod = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await Promise.all([dev.close(), prod.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

function savedSite(id: string, url: string, overrides: object = {}): object {
  const flags = { favorite: false, notify: false, autoOpen: false }
  const place = { url, scope: '', project: null, env: 'common', order: 0 }
  return { id, name: id, color: 'navy', ...flags, ...place, ...overrides }
}

const saveSites = (...sites: object[]): Promise<void> =>
  writeFile(join(userData, 'sites.json'), JSON.stringify(sites))

const devUrl = (): string => `${dev.url}/aaa/`
const prodUrl = (): string => `${prod.url}/aaa/`

/** 이름이 같은 ATLAS 홈페이지의 개발과 운영. */
const devSite = (overrides: object = {}): object =>
  savedSite('d', devUrl(), { name: '홈페이지', project: 'ATLAS', env: 'dev', ...overrides })
const prodSite = (): object =>
  savedSite('p', prodUrl(), { name: '홈페이지', project: 'ATLAS', env: 'prod', order: 1 })

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const tabSites = async (): Promise<(string | null)[]> =>
  (await state()).tabs.map((tab) => tab.siteId)
const banner = (): Locator => shell.getByRole('region', { name: '운영 환경 경고' })
const switchButton = (): Locator => shell.getByRole('button', { name: '개발 화면으로 전환' })
const palette = (): Locator => shell.getByRole('dialog', { name: '사이트 검색' })
const query = (): Locator => palette().getByRole('combobox')
const options = (): Locator => palette().getByRole('option')
const tabs = (): Locator => shell.getByRole('navigation', { name: '열린 탭' })

/** 화면이 다 열릴 때까지 기다린다. */
async function ready(url: string): Promise<void> {
  const loaded = "document.readyState === 'complete' && document.getElementById('who') !== null"
  await expect.poll(() => inSite(app, url, loaded).catch(() => false)).toBe(true)
}

async function openSite(id: string, url: string): Promise<void> {
  await shell.evaluate((siteId) => window.hub.openSite(siteId), id)
  await ready(url)
}

const visibleViews = (): Promise<boolean[]> =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].contentView.children.map((view) => view.getVisible())
  )

/** 보이는 사이트 화면이 콘텐츠 영역에 맞게 놓였는지 본다. */
async function expectViewInContent(): Promise<void> {
  await expect
    .poll(async () => {
      const region = await shell.getByRole('main').boundingBox()
      const bounds = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]
          .contentView.children.find((view) => view.getVisible())
          ?.getBounds()
      )
      return JSON.stringify(bounds) === JSON.stringify(region)
    })
    .toBe(true)
}

test('운영 사이트에는 "운영 환경입니다. 데이터 변경에 주의하세요."가 보인다', async () => {
  await saveSites(devSite(), prodSite())
  await start()
  await openSite('p', prodUrl())
  await expect(banner().getByText(WARNING)).toBeVisible()
  await expect(tabs().getByText('운영', { exact: true })).toBeVisible()
  await expectViewInContent()

  await openSite('d', devUrl())
  await expect(banner()).toHaveCount(0)
  await expect(tabs().getByText('개발', { exact: true })).toBeVisible()
  await expectViewInContent()

  await tabs().getByRole('button', { name: '홈', exact: true }).click()
  await expect(banner()).toHaveCount(0)
})

test('개발 탭이 운영 주소로 이동하면 띠가 나타난다', async () => {
  await saveSites(devSite(), prodSite())
  await start()
  await openSite('d', devUrl())
  await expect(banner()).toHaveCount(0)
  await inSite(app, devUrl(), `location.href = ${JSON.stringify(prodUrl())}`)
  await expect(banner().getByText(WARNING)).toBeVisible()
  expect(await tabSites()).toEqual(['d'])
  await expectViewInContent()
  // 탭의 사이트는 개발이지만 지금 보는 주소의 개발 화면으로 갈 수 있어야 한다.
  await switchButton().click()
  await expect.poll(async () => (await state()).tabs[0].url).toBe(devUrl())
  await expect(banner()).toHaveCount(0)
})

test('운영 사이트 안의 화면을 공통으로 등록해도 띠와 전환 버튼이 남는다', async () => {
  const orders = `${prod.url}/aaa/orders`
  await saveSites(
    devSite(),
    prodSite(),
    savedSite('o', orders, { name: '주문', scope: '/aaa/orders', order: 2 })
  )
  await start()
  await openSite('p', prodUrl())
  await shell.evaluate((url) => window.hub.openSite('p', url), orders)
  await ready(orders)
  await expect(banner()).toContainText(WARNING)
  await expect(switchButton()).toBeVisible()
  await openSite('o', orders)
  await expect(banner()).toContainText(WARNING)
})

test('"개발 화면으로 전환"은 같은 이름의 개발 사이트 탭을 연다', async () => {
  await saveSites(devSite(), prodSite())
  await start()
  await openSite('p', prodUrl())
  await switchButton().click()
  await ready(devUrl())
  await expect.poll(async () => (await state()).activeTabId).not.toBeNull()
  const { tabs: opened, activeTabId } = await state()
  expect(opened.map((tab) => tab.siteId)).toEqual(['p', 'd'])
  expect(activeTabId).toBe(opened[1].id)
  await expect(banner()).toHaveCount(0)
  await expect.poll(visibleViews).toEqual([false, true])
})

test('열어 둔 개발 탭이 이미 같은 화면이면 다시 불러오지 않는다', async () => {
  await saveSites(devSite(), prodSite())
  await start()
  await openSite('d', devUrl())
  await inSite(app, devUrl(), `location.href = ${JSON.stringify(`${devUrl()}two`)}`)
  await ready(`${devUrl()}two`)
  await inSite(app, `${devUrl()}two`, 'window.marker = 1')
  await openSite('p', prodUrl())
  await shell.evaluate((url) => window.hub.openSite('p', url), `${prodUrl()}two`)
  await ready(`${prodUrl()}two`)
  await switchButton().click()
  await expect.poll(visibleViews).toEqual([true, false])
  expect(await inSite(app, `${devUrl()}two`, 'window.marker ?? null')).toBe(1)
})

test('같은 이름의 개발 사이트가 없으면 개발 사이트 목록에서 고른다', async () => {
  await saveSites(
    devSite({ name: 'CRM' }),
    savedSite('e', `${dev.url}/bbb/`, { name: 'ERP', project: 'ATLAS', env: 'dev', order: 2 }),
    prodSite()
  )
  await start()
  await openSite('p', prodUrl())
  await switchButton().click()
  const menu = shell.getByRole('menu', { name: '개발 사이트 선택' })
  await expect(menu.getByRole('menuitem')).toHaveText(['ATLAS CRM (개발)', 'ATLAS ERP (개발)'])
  await expect.poll(visibleViews).toEqual([false])
  await shell.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect.poll(visibleViews).toEqual([true])

  await switchButton().click()
  await menu.getByRole('menuitem', { name: 'ATLAS ERP (개발)' }).click()
  await expect.poll(tabSites).toEqual(['p', 'e'])
  await expect.poll(visibleViews).toEqual([false, true])
})

test('개발 사이트가 없으면 전환 버튼을 숨긴다', async () => {
  await saveSites(prodSite())
  await start()
  await openSite('p', prodUrl())
  await expect(banner()).toBeVisible()
  await expect(switchButton()).toHaveCount(0)
})

test('사이트 화면에 포커스가 있어도 Ctrl+K가 검색 창을 연다', async () => {
  await saveSites(devSite(), prodSite(), savedSite('mail', `${dev.url}/mail/`, { name: '웹메일' }))
  await start()
  await openSite('p', prodUrl())
  await pressIn(app, prodUrl(), 'K', ['control'])
  await expect(query()).toBeFocused()
  await expect.poll(visibleViews).toEqual([false])
  // 키 입력이 실제로 앱 화면으로 가는지 본다. 막 뜬 창은 조금 늦게 활성 창이 된다.
  const focused = (): Promise<string> =>
    app.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL() ?? '')
  await expect.poll(focused).toBe(shell.url())
  await app.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.insertText('웹메'))
  await expect(query()).toHaveValue('웹메')
  await expect(options()).toHaveText([/웹메일/, /웹에서 검색/])
  await shell.keyboard.press('Enter')
  await expect(palette()).toHaveCount(0)
  await expect.poll(tabSites).toEqual(['p', 'mail'])
  await expect.poll(visibleViews).toEqual([false, true])
})

test('검색 창은 화살표로 고르고 환경을 글자로 보여 주며 Esc로 닫힌다', async () => {
  await saveSites(devSite(), prodSite())
  await start()
  await openSite('p', prodUrl())
  await pressIn(app, null, 'K', ['control'])
  await expect(options()).toHaveCount(2)
  await expect(options().nth(0)).toContainText('개발')
  await expect(options().nth(1)).toContainText('운영')
  await expect(options().nth(0)).toHaveAttribute('aria-selected', 'true')
  await shell.keyboard.press('ArrowDown')
  await expect(options().nth(1)).toHaveAttribute('aria-selected', 'true')
  await pressIn(app, null, 'K', ['control'])
  await expect(palette()).toHaveCount(1)
  await shell.keyboard.press('Escape')
  await expect(palette()).toHaveCount(0)
  await expect.poll(visibleViews).toEqual([true])

  await pressIn(app, prodUrl(), 'K', ['control'])
  await query().fill('없는 사이트')
  await expect(options()).toHaveText([/웹에서 검색/])
  await query().fill('')
  await options().nth(0).click()
  await expect.poll(tabSites).toEqual(['p', 'd'])
})

test('등록하지 않은 주소는 임시 탭으로 열린다', async () => {
  await saveSites(devSite())
  await start()
  const url = `${prod.url}/other/`
  const address = shell.getByRole('textbox', { name: '사이트 검색 또는 주소 입력' })
  await address.fill(url)
  await address.press('Enter')
  await ready(url)
  expect(await tabSites()).toEqual([null])
  await expect(shell.getByRole('toolbar').getByText('임시 탭')).toBeVisible()
  await expect(shell.getByLabel('현재 주소')).toHaveValue(url)

  // 고치지 않고 Enter를 누르면 탭을 늘리지 않고 새로고침한다.
  await inSite(app, url, 'window.marker = 1')
  await shell.getByLabel('현재 주소').press('Enter')
  await expect.poll(() => inSite(app, url, 'window.marker ?? null').catch(() => 1)).toBeNull()
  expect(await tabSites()).toEqual([null])

  // 고치다 만 주소는 Esc로 되돌린다.
  await shell.getByLabel('현재 주소').fill('고치는 중')
  await shell.getByLabel('현재 주소').press('Escape')
  await expect(shell.getByLabel('현재 주소')).toHaveValue(url)
})

test('임시 탭에서 입력한 주소는 그 탭에서 열리고, 사이트의 탭에서는 새 임시 탭으로 열린다', async () => {
  await saveSites(devSite())
  await start()
  await openSite('d', devUrl())
  const enter = async (url: string): Promise<void> => {
    await shell.getByLabel('현재 주소').fill(url)
    await shell.getByLabel('현재 주소').press('Enter')
    await ready(url)
  }
  const first = `${prod.url}/other/`
  await enter(first)
  expect(await tabSites()).toEqual(['d', null])
  await inSite(app, first, "document.cookie = 'login=yes; path=/'")

  // 같은 탭이라 로그인이 이어지고 뒤로 갈 수 있다.
  const second = `${prod.url}/other/next`
  await enter(second)
  expect(await tabSites()).toEqual(['d', null])
  expect(await inSite(app, second, 'document.cookie')).toContain('login=yes')
  await shell.getByRole('button', { name: '뒤로' }).click()
  await ready(first)

  // 등록한 사이트의 주소는 그 사이트의 탭에서 열고, 임시 탭은 그대로 둔다.
  await enter(`${devUrl()}next`)
  const { tabs: open, activeTabId } = await state()
  expect(open.map(({ siteId, url }) => [siteId, url])).toEqual([
    ['d', `${devUrl()}next`],
    [null, first]
  ])
  expect(activeTabId).toBe(open[0].id)
})

test('임시 탭의 주소줄에서 보고 있는 사이트를 바로 등록한다', async () => {
  await saveSites(devSite())
  await start()
  const register = shell.getByRole('button', { name: '사이트로 등록' })
  await openSite('d', devUrl())
  await expect(register).toHaveCount(0)
  const url = `${prod.url}/other/`
  await shell.evaluate((target) => window.hub.submitAddress(target), url)
  await ready(url)
  await register.click()
  const dialog = shell.getByRole('dialog', { name: '사이트 추가' })
  await expect(dialog.getByLabel('주소')).toHaveValue(url)
  await dialog.getByRole('button', { name: '저장' }).click()
  await expect(dialog).toHaveCount(0)
  expect((await state()).sites.map((site) => site.url)).toEqual([devUrl(), url])
  // 이미 등록한 주소에는 버튼을 두지 않는다.
  await expect(shell.getByLabel('현재 주소')).toHaveValue(url)
  await expect(register).toHaveCount(0)
})

/** 실제 검색 사이트에 접속하지 않고 빈 화면으로 답한다. */
const stubWebSearch = (): Promise<void> =>
  app.evaluate(({ app: electron }) => {
    electron.on('session-created', (created) =>
      created.protocol.handle(
        'https',
        () => new Response('<title>검색 결과</title>', { headers: { 'content-type': 'text/html' } })
      )
    )
  })
const searched = async (): Promise<(string | null)[]> =>
  (await state()).tabs.map(({ url }) => {
    const { origin, pathname, searchParams } = new URL(url)
    return `${origin}${pathname}` === 'https://www.google.com/search' ? searchParams.get('q') : url
  })

test('주소창에 주소가 아닌 글자를 넣으면 웹에서 검색한다', async () => {
  await saveSites(devSite(), prodSite())
  await start()
  await stubWebSearch()
  const address = shell.getByRole('textbox', { name: '사이트 검색 또는 주소 입력' })
  await address.fill('네이버')
  await address.press('Enter')
  await expect.poll(searched).toEqual(['네이버'])
  await expect(palette()).toBeHidden()

  // 다시 검색하면 같은 탭에서 열린다.
  await shell.getByLabel('현재 주소').fill('날씨 a&b')
  await shell.getByLabel('현재 주소').press('Enter')
  await expect.poll(searched).toEqual(['날씨 a&b'])
})

test('이름이 맞는 사이트가 있으면 목록을 먼저 보여 주고, 끝에서 웹 검색을 고른다', async () => {
  await saveSites(devSite(), prodSite())
  await start()
  const address = shell.getByRole('textbox', { name: '사이트 검색 또는 주소 입력' })
  await address.fill('ATLAS 홈')
  await address.press('Enter')
  await expect(query()).toHaveValue('ATLAS 홈')
  await expect(options()).toHaveCount(3)
  expect((await state()).notice).toBeNull()
  expect((await state()).tabs).toEqual([])
  await stubWebSearch()
  await options().filter({ hasText: '웹에서 검색' }).click()
  await expect.poll(searched).toEqual(['ATLAS 홈'])
})

test('주소창에 열 수 없는 주소를 넣으면 이유를 알린다', async () => {
  await saveSites()
  await start()
  const address = shell.getByRole('textbox', { name: '사이트 검색 또는 주소 입력' })
  await address.fill('javascript:alert(1)')
  await address.press('Enter')
  await expect(shell.getByRole('status')).toContainText('열 수 없는 주소입니다.')
})

test('http 주소에는 "암호화되지 않음"이 보인다', async () => {
  await saveSites(devSite())
  await start()
  await openSite('d', devUrl())
  await expect(shell.getByRole('toolbar').getByText('암호화되지 않음')).toBeVisible()
})

test('Ctrl+W는 보고 있는 탭만 닫고, 홈에서는 아무것도 하지 않는다', async () => {
  await saveSites(devSite(), prodSite())
  await start()
  await openSite('d', devUrl())
  await openSite('p', prodUrl())
  await pressIn(app, prodUrl(), 'W', ['control'])
  await expect.poll(tabSites).toEqual(['d'])
  await pressIn(app, null, 'W', ['control'])
  await expect.poll(tabSites).toEqual([])
  await pressIn(app, null, 'W', ['control'])
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
})

test('Ctrl+R과 F5는 앱 화면이 아니라 보고 있는 사이트를 새로고침한다', async () => {
  await saveSites(devSite())
  await start()
  await openSite('d', devUrl())
  await shell.evaluate(() => Object.assign(window, { marker: 1 }))
  const reloaded = (): Promise<unknown> =>
    inSite(app, devUrl(), 'window.marker ?? null').catch(() => 1)
  for (const [target, key, modifiers] of [
    [devUrl(), 'R', ['control']],
    [devUrl(), 'F5', []],
    [null, 'R', ['control']],
    [null, 'F5', []]
  ] as const) {
    await inSite(app, devUrl(), 'window.marker = 1')
    await pressIn(app, target, key, modifiers)
    await expect.poll(reloaded).toBeNull()
    await ready(devUrl())
  }
  expect(await shell.evaluate(() => 'marker' in window)).toBe(true)
})

test('대화상자가 열린 동안에는 단축키가 뒤의 탭과 창을 건드리지 않는다', async () => {
  await saveSites(devSite())
  await start()
  await openSite('d', devUrl())
  await inSite(app, devUrl(), 'window.marker = 1')
  const sidebar = shell.getByRole('complementary')
  const pressAll = async (): Promise<void> => {
    for (const key of ['K', 'W', 'R']) await pressIn(app, null, key, ['control'])
    await pressIn(app, null, 'F5')
    await shell.waitForTimeout(300)
  }

  await sidebar.getByRole('button', { name: '사이트 추가' }).click()
  const form = shell.getByRole('dialog', { name: '사이트 추가' })
  await form.getByLabel('이름', { exact: true }).fill('입력 중')
  await pressAll()
  await expect(palette()).toHaveCount(0)
  await expect(form.getByLabel('이름', { exact: true })).toHaveValue('입력 중')
  await shell.keyboard.press('Escape')

  // 목록의 관리 버튼은 마우스를 올려야 보인다. 오른쪽 클릭으로 메뉴를 연다.
  await sidebar.getByRole('button', { name: '홈페이지', exact: true }).click({ button: 'right' })
  await shell.getByRole('menuitem', { name: '삭제' }).click()
  const confirm = shell.getByRole('dialog', { name: /삭제할까요/ })
  await pressAll()
  await expect(confirm).toBeVisible()
  await expect(palette()).toHaveCount(0)
  expect(await tabSites()).toEqual(['d'])
  expect(await inSite(app, devUrl(), 'window.marker ?? null')).toBe(1)
})

test('기본 메뉴가 없고 확대 단축키는 앱 화면에 영향이 없다', async () => {
  await start()
  expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu() === null)).toBe(true)
  for (const key of ['=', '+', '-', '0']) {
    await pressIn(app, null, key, ['control'])
    await shell.keyboard.press(`Control+${key === '+' ? 'Shift+Equal' : key}`)
  }
  await shell.waitForTimeout(300)
  const zoom = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.getZoomFactor()
  )
  expect(zoom).toBe(1)
})

type Kept = readonly (readonly [string, string])[]

/** 시험이 사용자의 클립보드를 덮어쓰지 않게 보관한다. 글자가 아닌 것이 있으면 되돌릴 수 없어 null이다. */
function takeClipboard(): Promise<Kept | null> {
  return app.evaluate(async ({ clipboard }) => {
    const kept: (readonly [string, string])[] = []
    for (const item of await clipboard.read()) {
      for (const type of item.types) {
        // 웹에서 복사하면 붙는 출처 정보다. 내용이 아니므로 되돌리지 않는다.
        if (type.includes('Chromium internal')) continue
        if (!type.startsWith('text/')) return null
        kept.push([type, await (await item.getType<'text/plain'>(type as 'text/plain')).text()])
      }
    }
    return kept
  })
}

function restoreClipboard(kept: Kept): Promise<void> {
  return app.evaluate(async ({ clipboard, ClipboardItem }, entries) => {
    if (entries.length === 0) clipboard.clear()
    else await clipboard.write([new ClipboardItem(Object.fromEntries(entries))])
  }, kept)
}

// 진짜 Ctrl+C/V는 사용자의 클립보드를 덮어쓰므로 켠 사람만 돌린다.
const USE_REAL_CLIPBOARD = process.env.E2E_REAL_CLIPBOARD === '1'

test('편집 단축키는 앱 화면과 사이트 화면의 입력칸에서 동작한다', async () => {
  test.skip(!USE_REAL_CLIPBOARD, '진짜 클립보드를 씁니다. E2E_REAL_CLIPBOARD=1일 때만 돌립니다.')
  await saveSites(devSite())
  await start()
  const saved = await takeClipboard()
  test.skip(saved === null, '클립보드에 글자가 아닌 내용이 있습니다.')
  try {
    const address = shell.getByRole('textbox', { name: '사이트 검색 또는 주소 입력' })
    await address.fill('복사할 글')
    for (const key of ['A', 'C']) await pressIn(app, null, key, ['control'])
    await address.fill('')
    await pressIn(app, null, 'V', ['control'])
    await expect(address).toHaveValue('복사할 글')
    await pressIn(app, null, 'Z', ['control'])
    await expect(address).toHaveValue('')

    await openSite('d', devUrl())
    const inPage = (js: string): Promise<unknown> => inSite(app, devUrl(), js)
    await inPage(`document.body.innerHTML = '<input id="a" value="abc"><input id="b">'`)
    await inPage(`document.getElementById('a').focus()`)
    for (const key of ['A', 'C']) await pressIn(app, devUrl(), key, ['control'])
    await inPage(`document.getElementById('b').focus()`)
    await pressIn(app, devUrl(), 'V', ['control'])
    await expect.poll(() => inPage(`document.getElementById('b').value`)).toBe('abc')
    await pressIn(app, devUrl(), 'Z', ['control'])
    await expect.poll(() => inPage(`document.getElementById('b').value`)).toBe('')
  } finally {
    await restoreClipboard(saved ?? [])
  }
})
