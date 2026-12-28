import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp, pressIn } from './helpers'

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

async function start(): Promise<void> {
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await shell.waitForFunction(() => 'hub' in window)
}

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())

function savedSite(id: string, path: string, order: number, autoOpen: boolean): object {
  const flags = { favorite: false, notify: false, autoOpen }
  const url = `${fixture.url}${path}`
  return { id, name: id, url, scope: '', project: null, env: 'common', color: 'navy', order, ...flags }
}

const saveSites = (...sites: object[]): Promise<void> =>
  writeFile(join(userData, 'sites.json'), JSON.stringify(sites))

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
})

test.afterEach(async () => {
  // 저장하지 않은 화면이 남아 있으면 앱이 끝나지 않고 묻는다.
  await answerWith('나가기').catch(() => undefined)
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('자동 열기 사이트는 순서대로 탭이 생기고 홈이 활성이다', async () => {
  await saveSites(
    savedSite('late', '/late/', 2, true),
    savedSite('none', '/none/', 1, false),
    savedSite('early', '/early/', 0, true)
  )
  await start()
  await expect.poll(async () => (await state()).tabs.map((tab) => tab.siteId)).toEqual(['early', 'late'])
  expect((await state()).activeTabId).toBeNull()
})

test('깨진 사이트 파일을 보존하고 알린다', async () => {
  await writeFile(join(userData, 'sites.json'), '{broken')
  await start()
  expect((await state()).notice).toContain('sites.json.bak')
  expect(await readdir(userData)).toContain('sites.json.bak')
})

test('앱 화면은 다른 주소로 이동하지 않고 새 창도 열지 않는다', async () => {
  await start()
  const before = shell.url()
  const opened = await shell.evaluate((url) => {
    const popup = window.open(url)
    window.location.href = url
    return popup !== null
  }, `${fixture.url}/evil/`)
  expect(opened).toBe(false)
  await shell.waitForTimeout(500)
  expect(shell.url()).toBe(before)
  expect(app.windows()).toHaveLength(1)
})

test('사이트 화면에는 window.hub가 없고 웹 주소가 아닌 새 창을 열지 못한다', async () => {
  await saveSites(savedSite('a', '/aaa/', 0, true))
  await start()
  const url = `${fixture.url}/aaa/`
  await expect
    .poll(() => inSite(app, url, "'hub' in window || typeof require").catch(() => null))
    .toBe('undefined')
  expect(await inSite(app, url, "window.open('data:text/html,x') === null")).toBe(true)
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
})

test('형식이 다른 인자는 거부한다', async () => {
  await start()
  const rejected = await shell.evaluate(async () => {
    const hub = window.hub as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
    const attempts = [
      hub.openSite(1),
      hub.openSite('a', {}),
      hub.activateTab(undefined),
      hub.closeTab(null),
      hub.navigate('loadURL'),
      hub.submitAddress(['x']),
      hub.setContentBounds({ x: 0, y: 0, width: Number.NaN, height: 1 }),
      hub.setOverlayOpen('yes'),
      hub.updateSite(1, {}, {}),
      hub.deleteSite({}),
      hub.reorderSites([1]),
      hub.hasAccounts(1)
    ]
    return (await Promise.allSettled(attempts)).map((attempt) => attempt.status)
  })
  expect(new Set(rejected)).toEqual(new Set(['rejected']))
  const created = await shell.evaluate(() => window.hub.createSite(null as never))
  expect(created.ok).toBe(false)
})

test('주소창 입력은 등록 사이트 탭이나 로그인이 분리된 임시 탭으로 열린다', async () => {
  await saveSites(savedSite('a', '/aaa/', 0, false))
  await start()
  const submit = (text: string): Promise<{ ok: boolean }> =>
    shell.evaluate((value) => window.hub.submitAddress(value), text)
  expect(await submit(`${fixture.url}/aaa/x`)).toEqual({ ok: true, value: null })
  expect(await submit(`${fixture.url}/other/`)).toEqual({ ok: true, value: null })
  expect((await submit('javascript:alert(1)')).ok).toBe(false)
  expect((await submit('회의실 예약')).ok).toBe(false)
  const { tabs, activeTabId } = await state()
  expect(tabs.map((tab) => tab.siteId)).toEqual(['a', null])
  expect(tabs[1]).toMatchObject({ id: activeTabId, insecure: true, screenEnv: 'common' })
  const isPersistent = (path: string): Promise<boolean | undefined> =>
    app.evaluate(
      ({ webContents }, url) =>
        webContents.getAllWebContents().find((c) => c.getURL() === url)?.session.isPersistent(),
      `${fixture.url}${path}`
    )
  await expect.poll(() => isPersistent('/aaa/x')).toBe(true)
  await expect.poll(() => isPersistent('/other/')).toBe(false)
})

test('뒤로, 앞으로 이동 상태와 콘텐츠 영역을 반영한다', async () => {
  await saveSites(savedSite('a', '/aaa/', 0, false))
  await start()
  // 앱 화면이 처음 자리를 알린 뒤에 시험 값을 보낸다.
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
  await shell.evaluate(async (url) => {
    await window.hub.setContentBounds({ x: 10, y: 20.4, width: 300, height: 200 })
    await window.hub.openSite('a')
    await new Promise((resolve) => setTimeout(resolve, 500))
    await window.hub.openSite('a', url)
  }, `${fixture.url}/aaa/two`)
  await expect.poll(async () => (await state()).tabs[0]).toMatchObject({
    url: `${fixture.url}/aaa/two`,
    title: '시험 화면',
    canGoBack: true,
    canGoForward: false,
    loading: false
  })
  const bounds = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].contentView.children[0].getBounds()
  )
  expect(bounds).toEqual({ x: 10, y: 20, width: 300, height: 200 })
  await shell.evaluate(() => window.hub.navigate('back'))
  await expect.poll(async () => (await state()).tabs[0]).toMatchObject({
    url: `${fixture.url}/aaa/`,
    canGoForward: true
  })
})

test('사이트 화면에서 누른 Ctrl+K를 앱 화면에 알린다', async () => {
  await saveSites(savedSite('a', '/aaa/', 0, false))
  await start()
  await shell.evaluate(async () => {
    window.hub.onShortcut((name) => (document.title = `shortcut:${name}`))
    await window.hub.openSite('a')
  })
  await expect.poll(() => inSite(app, fixture.url, '1').catch(() => null)).toBe(1)
  await app.evaluate(({ webContents }, url) => {
    const site = webContents.getAllWebContents().find((c) => c.getURL().startsWith(url))
    site?.sendInputEvent({ type: 'keyDown', keyCode: 'K', modifiers: ['control'] })
  }, fixture.url)
  await expect(shell).toHaveTitle('shortcut:search')
})

test('열지 못한 주소는 이유를 알린다', async () => {
  await start()
  const closed = await startFixture(0)
  await closed.close()
  await shell.evaluate((url) => window.hub.submitAddress(url), `${closed.url}/`)
  await expect.poll(async () => (await state()).notice).toContain('열지 못했습니다')
})

test('사이트가 열린 채 창을 닫아도 오류 없이 종료된다', async () => {
  await writeFile(join(userData, 'settings.json'), JSON.stringify({ chatSiteId: null, alerts: { keepInTray: false } }))
  await saveSites(savedSite('a', '/aaa/', 0, false))
  await start()
  await shell.evaluate(() => window.hub.openSite('a'))
  await expect.poll(() => inSite(app, fixture.url, '1').catch(() => null)).toBe(1)
  const child = app.process()
  const exited = new Promise((resolve) => child.once('exit', resolve))
  await app
    .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    .catch(() => undefined)
  expect(await exited).toBe(0)
})

test('자동 열기에 실패해도 손상된 파일 알림은 사용자가 동작할 때까지 남는다', async () => {
  const closed = await startFixture(0)
  await closed.close()
  await saveSites({ ...savedSite('down', '/', 0, true), url: `${closed.url}/` })
  await writeFile(join(userData, 'accounts.json'), '{broken')
  await start()
  await expect.poll(async () => (await state()).notice).toContain('열지 못했습니다')
  expect((await state()).notice).toContain('accounts.json.bak')
  await shell.evaluate(() => window.hub.activateTab(null))
  expect((await state()).notice).toBeNull()
})

interface AskedDialog {
  readonly buttons: string[]
  readonly defaultId: number
  readonly cancelId: number
}
type WithAsked = typeof globalThis & { asked: AskedDialog[] }

const asked = (): Promise<AskedDialog[]> => app.evaluate(() => (globalThis as WithAsked).asked)

/** 확인 창 대신 label 버튼을 고른 것으로 한다. */
function answerWith(label: string): Promise<void> {
  return app.evaluate(({ dialog }, wanted) => {
    const store = globalThis as WithAsked
    store.asked = []
    dialog.showMessageBoxSync = ((_window: unknown, options: AskedDialog) => {
      const { buttons, defaultId, cancelId } = options
      store.asked = [...store.asked, { buttons, defaultId, cancelId }]
      return buttons.indexOf(wanted)
    }) as typeof dialog.showMessageBoxSync
  }, label)
}

const contentsCount = (): Promise<number> =>
  app.evaluate(({ webContents }) => webContents.getAllWebContents().length)

/** 하나뿐이거나 맨 앞에 있는 사이트 화면의 자리. */
const siteView = (): Promise<{ bounds: Electron.Rectangle; visible: boolean } | undefined> =>
  app.evaluate(({ BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows()[0].contentView.children[0]
    return view && { bounds: view.getBounds(), visible: view.getVisible() }
  })

/** 저장하지 않은 내용이 있는 화면. Chromium은 사용자가 만진 화면에서만 beforeunload를 따른다. */
async function openUnsavedPage(url: string): Promise<void> {
  await saveSites(savedSite('a', '/aaa/', 0, false))
  await start()
  await shell.evaluate(() => window.hub.openSite('a'))
  const ready = "document.readyState === 'complete' && document.getElementById('who') !== null"
  await expect.poll(() => inSite(app, url, ready).catch(() => false)).toBe(true)
  await app.evaluate(async ({ webContents }, target) => {
    const page = webContents.getAllWebContents().find((c) => c.getURL() === target)
    const js = "addEventListener('beforeunload', (event) => event.preventDefault()); true"
    await page?.executeJavaScript(js, true)
  }, url)
}

test('저장하지 않은 화면을 떠날 때 묻고, 고른 대로 한다', async () => {
  const url = `${fixture.url}/aaa/`
  await openUnsavedPage(url)
  const go = (): Promise<unknown> =>
    shell.evaluate((to) => window.hub.submitAddress(to), `${url}next`)

  await answerWith('머무르기')
  await go()
  await expect.poll(asked).toEqual([
    { buttons: ['머무르기', '나가기'], defaultId: 0, cancelId: 0 }
  ])
  await expect.poll(async () => (await state()).tabs[0]).toMatchObject({ url, loading: false })
  await shell.evaluate(() => window.hub.navigate('reload'))
  await expect.poll(async () => (await asked()).length).toBe(2)
  expect((await state()).notice).toBeNull()

  await answerWith('나가기')
  await go()
  await expect.poll(async () => (await state()).tabs[0].url).toBe(`${url}next`)
  await expect.poll(() => inSite(app, `${url}next`, '1').catch(() => null)).toBe(1)
  expect(await asked()).toHaveLength(1)
})

test('저장하지 않은 화면도 사이트를 지우면 묻지 않고 닫는다', async () => {
  await openUnsavedPage(`${fixture.url}/aaa/`)
  await answerWith('머무르기')
  await shell.evaluate(() => window.hub.deleteSite('a'))
  expect((await state()).tabs).toEqual([])
  await expect.poll(contentsCount).toBe(1)
  expect(await asked()).toEqual([])
})

test('저장하지 않은 탭을 닫으면 묻고, 머무르기를 고르면 그대로 쓸 수 있다', async () => {
  const url = `${fixture.url}/aaa/`
  await openUnsavedPage(url)
  await answerWith('머무르기')
  const before = { state: await state(), view: await siteView() }
  const closeTab = (): Promise<void> =>
    shell.evaluate((id) => window.hub.closeTab(id), before.state.tabs[0].id)
  await closeTab()
  expect(await asked()).toEqual([{ buttons: ['머무르기', '나가기'], defaultId: 0, cancelId: 0 }])
  expect({ state: await state(), view: await siteView() }).toEqual(before)
  expect(before.view?.visible).toBe(true)

  // 단축키와 팝업이 계속 동작한다.
  await pressIn(app, url, 'W', ['control'])
  await expect.poll(async () => (await asked()).length).toBe(2)
  await inSite(app, url, `window.popup = window.open('${url}pop', 'pop', 'width=300,height=200'); true`)
  await expect.poll(() => inSite(app, `${url}pop`, '1').catch(() => null)).toBe(1)

  await answerWith('나가기')
  await closeTab()
  expect((await state()).tabs).toEqual([])
  expect(await asked()).toHaveLength(1)
  await expect.poll(contentsCount).toBe(1)
})

test('앱 창을 닫을 때도 묻고, 머무르기를 고르면 앱이 남는다', async () => {
  await writeFile(join(userData, 'settings.json'), JSON.stringify({ chatSiteId: null, alerts: { keepInTray: false } }))
  await openUnsavedPage(`${fixture.url}/aaa/`)
  // 묻는 탭이 뒤에 있으면 앞으로 가져온다.
  await shell.evaluate(() => window.hub.activateTab(null))
  await answerWith('머무르기')
  const closeWindow = (): Promise<void> =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closeWindow()
  await expect.poll(async () => (await asked()).length).toBe(1)
  const { tabs, activeTabId } = await state()
  expect(tabs.map((tab) => tab.id)).toEqual([activeTabId])
  expect((await siteView())?.visible).toBe(true)
  // 최소화한 채로 닫아도 묻는 창이 보이게 창을 되돌린다.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
  await closeWindow()
  await expect.poll(async () => (await asked()).length).toBe(2)
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized())).toBe(false)

  await answerWith('나가기')
  const child = app.process()
  const exited = new Promise((resolve) => child.once('exit', resolve))
  await closeWindow().catch(() => undefined)
  expect(await exited).toBe(0)
})

const failure = (): Locator => shell.getByRole('region', { name: '페이지 오류' })
const retry = (): Promise<void> => failure().getByRole('button', { name: '다시 시도' }).click()

test('열지 못한 탭에는 사이트 이름과 다시 시도가 보이고, 열리면 사라진다', async () => {
  const closed = await startFixture(0)
  await closed.close()
  const url = `${closed.url}/down/`
  await saveSites({ ...savedSite('down', '/', 0, false), url }, savedSite('a', '/aaa/', 1, false))
  await start()
  await shell.evaluate(() => window.hub.openSite('down'))
  await expect(failure()).toContainText('down')
  await expect(failure()).toContainText('ERR_CONNECTION_REFUSED')
  expect((await siteView())?.visible).toBe(false)

  // 다시 실패해도 빈 화면이 남지 않는다.
  await retry()
  await expect(failure()).toBeVisible()
  await expect.poll(async () => (await state()).tabs[0].loading).toBe(false)
  await expect(failure()).toBeVisible()

  // 다른 탭에는 보이지 않는다.
  await shell.evaluate(() => window.hub.openSite('a'))
  await expect(failure()).toHaveCount(0)
  await shell.evaluate(() => window.hub.openSite('down'))
  await expect(failure()).toBeVisible()

  const reopened = await startFixture(Number(new URL(url).port))
  try {
    await retry()
    await expect.poll(() => inSite(app, url, "document.getElementById('who') !== null").catch(() => null)).toBe(true)
    await expect(failure()).toHaveCount(0)
    expect((await siteView())?.visible).toBe(true)
    expect((await state()).tabs[0].loadError).toBeNull()
  } finally {
    await reopened.close()
  }
})

test('이동하다가 취소된 것은 오류로 보지 않는다', async () => {
  const url = `${fixture.url}/aaa/`
  await saveSites(savedSite('a', '/aaa/', 0, false))
  await start()
  await shell.evaluate(() => window.hub.openSite('a'))
  await expect.poll(() => inSite(app, url, '1').catch(() => null)).toBe(1)
  await inSite(app, url, "location.href = 'one'; location.href = 'two'; true")
  await expect.poll(async () => (await state()).tabs[0]).toMatchObject({ url: `${url}two`, loadError: null })
  // 파일을 내려받는 이동은 화면을 바꾸지 않고 취소된다.
  await app.evaluate(({ session }) => {
    session.fromPartition('persist:site-a').on('will-download', (event) => event.preventDefault())
  })
  await inSite(app, `${url}two`, "location.href = 'download'; true")
  await shell.waitForTimeout(500)
  expect((await state()).tabs[0]).toMatchObject({ url: `${url}two`, loadError: null })
  expect((await siteView())?.visible).toBe(true)
})

test('화면이 비정상 종료되면 알리고, 다시 시도하면 열린다', async () => {
  const url = `${fixture.url}/aaa/login`
  await saveSites(savedSite('a', '/aaa/', 0, false))
  await start()
  for (const username of ['u1', 'u2']) {
    const input = { siteId: 'a', label: username, username, password: 'pw' }
    expect(await shell.evaluate((value) => window.hub.saveAccount(value), input)).toMatchObject({ ok: true })
  }
  await shell.evaluate((to) => window.hub.openSite('a', to), url)
  const choice = shell.getByRole('region', { name: '계정 고르기' })
  await expect(choice).toBeVisible()
  await app.evaluate(({ webContents }, target) => {
    webContents.getAllWebContents().find((c) => c.getURL() === target)?.forcefullyCrashRenderer()
  }, url)
  await expect(failure()).toContainText('예기치 않게 종료')
  await expect(choice).toHaveCount(0)
  expect((await siteView())?.visible).toBe(false)
  await retry()
  await expect(failure()).toHaveCount(0)
  await expect(choice).toBeVisible()
  expect((await siteView())?.visible).toBe(true)
})

test('같은 주소를 두 번 등록했으면 주소창은 보고 있는 사이트의 탭에서 연다', async () => {
  await saveSites(savedSite('admin', '/aaa/', 0, false), savedSite('user', '/aaa/', 1, false))
  await start()
  await shell.evaluate(() => window.hub.openSite('user'))
  await shell.evaluate((to) => window.hub.submitAddress(to), `${fixture.url}/aaa/next`)
  const { tabs } = await state()
  expect(tabs.map((tab) => tab.siteId)).toEqual(['user'])
  await expect.poll(async () => (await state()).tabs[0].url).toBe(`${fixture.url}/aaa/next`)
})

test('메뉴를 열면 숨긴 사이트 화면 자리에 마지막 모습이 남는다', async () => {
  await saveSites(savedSite('a', '/aaa/', 0, false))
  await start()
  await shell.evaluate(() => window.hub.openSite('a'))
  await expect.poll(async () => (await state()).tabs[0]?.loading).toBe(false)
  const snapshot = shell.locator('img.site-snapshot')

  await shell.locator('.site-open').first().click({ button: 'right' })
  await expect.poll(async () => (await siteView())?.visible).toBe(false)
  await expect(snapshot).toHaveAttribute('src', /^data:image\/jpeg;base64,/)

  await shell.keyboard.press('Escape')
  await expect.poll(async () => (await siteView())?.visible).toBe(true)
  await expect(snapshot).toHaveCount(0)
})

test('화면을 숨기기 전에 닫아도 입력은 사이트 화면으로 돌아간다', async () => {
  await saveSites(savedSite('a', '/aaa/', 0, false))
  await start()
  await shell.evaluate(() => window.hub.openSite('a'))
  await expect.poll(async () => (await state()).tabs[0]?.loading).toBe(false)
  const siteFocused = (): Promise<boolean> =>
    app.evaluate(({ BrowserWindow }) => {
      const view = BrowserWindow.getAllWindows()[0].contentView.children[0]
      return (view as Electron.WebContentsView).webContents.isFocused()
    })
  await expect.poll(siteFocused).toBe(true)
  await shell.evaluate(async () => {
    await window.hub.captureSite()
    await window.hub.setOverlayOpen(false)
  })
  await expect.poll(siteFocused).toBe(true)
})
