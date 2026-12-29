import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { clickIn, inSite, launchApp, pressIn, tryInSite, typeInto } from './helpers'
import { moveToTab, natives, popups, stubNatives } from './popup-helpers'

const PASSWORD = 'pw-1'

let first: Fixture
let second: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const urlA = (): string => `${first.url}/aaa/`
const urlB = (): string => `${first.url}/bbb/`
const urlP = (): string => `${second.url}/prod/`
/** 탭에 여는 주소. 화면은 주소의 앞부분으로 찾으므로 팝업의 주소와 겹치지 않아야 한다. */
const homeA = (): string => `${urlA()}home`
const homeP = (): string => `${urlP()}home`

function savedSite(id: string, url: string, env: string, order: number): object {
  const flags = { favorite: false, notify: false, autoOpen: false }
  return { id, name: id, url, scope: '', project: null, env, color: 'navy', order, ...flags }
}

test.beforeEach(async () => {
  first = await startFixture(0)
  second = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const sites = [
    savedSite('A', urlA(), 'dev', 0),
    savedSite('B', urlB(), 'dev', 1),
    savedSite('P', urlP(), 'prod', 2)
  ]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
  await stubNatives(app)
})

test.afterEach(async () => {
  // 나가지 못하게 막는 화면이 남아 있으면 앱이 끝나지 않고 묻는다.
  await stubNatives(app, 1).catch(() => undefined)
  await app.close().catch(() => undefined)
  await Promise.all([first.close(), second.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const saveBar = (): Locator => shell.getByRole('region', { name: '계정 저장' })
const choiceBar = (): Locator => shell.getByRole('region', { name: '계정 고르기' })
const shown = (url: string, js: string): Promise<unknown> => tryInSite(app, url, js)
const wait = (): Promise<void> => shell.waitForTimeout(600)
/** 등록하지 않은 주소를 연 임시 탭의 수. */
const outsideTabs = async (): Promise<number> =>
  (await state()).tabs.filter(({ siteId }) => siteId === null).length
const popupCount = async (): Promise<number> => (await popups(app)).length
const popupUrls = async (): Promise<string[]> => (await popups(app)).map(({ url }) => url).sort()

async function open(id: string, url: string): Promise<void> {
  await shell.evaluate(([siteId, to]) => window.hub.openSite(siteId, to), [id, url] as const)
  await expect.poll(() => shown(url, 'document.readyState')).toBe('complete')
}

/** from 화면에서 window.open을 부르고, 그 주소가 열리기를 기다린다. */
async function popUp(from: string, url: string, name = 'pop'): Promise<void> {
  const args = [url, name, 'width=500,height=400'].map((arg) => JSON.stringify(arg)).join()
  await inSite(app, from, `window.popup = window.open(${args}); true`)
  await expect.poll(() => shown(url, 'document.readyState')).toBe('complete')
}

const VALUES = "['id', 'pw'].map((name) => document.querySelector(`[name=${name}]`)?.value ?? null)"
const values = (url: string): Promise<unknown> => shown(url, VALUES)

async function signIn(url: string, user: string): Promise<void> {
  await expect.poll(() => shown(url, "document.querySelector('[name=pw]') !== null")).toBe(true)
  await typeInto(app, url, 'id', user)
  await typeInto(app, url, 'pw', PASSWORD)
  await clickIn(app, url, 'button')
}

async function saveAccount(username: string): Promise<void> {
  const input = { siteId: 'A', label: username, username, password: PASSWORD }
  const saved = await shell.evaluate((value) => window.hub.saveAccount(value), input)
  expect(saved).toMatchObject({ ok: true })
}

/** 이름을 붙인 빈 창을 열고 그 창으로 form을 전송한다. */
const OPEN_APPROVAL = `
  window.approved = (doc) => { window.result = doc }
  window.popup = window.open('about:blank', 'approvalPop', 'width=500,height=400')
  document.body.insertAdjacentHTML('beforeend',
    '<form method="post" action="approval" target="approvalPop"><input name="doc" value="doc-7"></form>')
  document.querySelector('form').submit()
  true`

test('about:blank 팝업에 form을 전송하면 앱 안 창에서 열리고 opener가 있다', async () => {
  await open('A', homeA())
  await inSite(app, homeA(), OPEN_APPROVAL)
  const approval = `${urlA()}approval`
  await expect.poll(popupUrls).toEqual([approval])
  const seen = "['method', 'doc'].map((id) => document.getElementById(id)?.textContent)"
  await expect.poll(() => shown(approval, seen)).toEqual(['POST', 'doc-7'])
  expect(await inSite(app, approval, 'window.opener !== null')).toBe(true)
  expect(await inSite(app, homeA(), 'window.popup.closed')).toBe(false)

  await clickIn(app, approval, 'button')
  await expect.poll(popupCount).toBe(0)
  expect(await inSite(app, homeA(), '[window.result, window.popup.closed]')).toEqual(['doc-7', true])
  expect((await state()).tabs).toHaveLength(1)
})

test('target이 _blank인 form을 POST로 전송하면 새 탭에서 열린다', async () => {
  await open('A', homeA())
  const js = OPEN_APPROVAL.replace(/window\.popup = .*\n/, '').replaceAll('"approvalPop"', '"_blank"')
  await inSite(app, homeA(), js)
  const doc = "document.getElementById('doc').textContent"
  await expect.poll(() => shown(`${urlA()}approval`, doc)).toBe('doc-7')
  expect(await popupCount()).toBe(0)
  expect((await state()).tabs.map(({ url }) => url)).toEqual([homeA(), `${urlA()}approval`])
})

test('본인인증처럼 다른 주소를 거쳐 돌아오는 팝업도 띄운 화면에 결과를 넘긴다', async () => {
  await open('A', homeA())
  await inSite(app, homeA(), 'window.approved = (doc) => { window.result = doc }; true')
  // localhost와 127.0.0.1은 origin이 다르다.
  const outside = first.url.replace('127.0.0.1', 'localhost') + '/auth/'
  await popUp(homeA(), outside)
  await inSite(app, outside, `setTimeout(() => { location.href = '${urlA()}approval' }); true`)
  const approval = `${urlA()}approval`
  await expect.poll(() => shown(approval, 'document.readyState')).toBe('complete')
  await inSite(app, approval, "document.getElementById('doc').textContent = 'verified'; true")
  await clickIn(app, approval, 'button')
  await expect.poll(popupCount).toBe(0)
  expect(await inSite(app, homeA(), 'window.result')).toBe('verified')
})

test('팝업은 부모의 로그인 상태를 쓴다', async () => {
  await open('A', `${urlA()}login`)
  await signIn(`${urlA()}login`, 'userA')
  const who = "document.getElementById('who')?.textContent"
  await expect.poll(() => shown(urlA(), who)).toBe('userA')
  await open('A', homeA())
  await popUp(homeA(), `${urlA()}doc`)
  expect(await inSite(app, `${urlA()}doc`, who)).toBe('userA')
  const same = await app.evaluate(({ webContents, session }, url) => {
    const popup = webContents.getAllWebContents().find((contents) => contents.getURL() === url)
    return popup?.session === session.fromPartition('persist:site-A')
  }, `${urlA()}doc`)
  expect(same).toBe(true)
})

test('팝업에는 앱이나 Node를 다루는 API가 없고, 창 옵션으로도 켤 수 없다', async () => {
  await open('A', homeA())
  const features = 'width=300,height=300,nodeIntegration=yes,contextIsolation=no,frame=no,opacity=0,show=no'
  await inSite(app, homeA(), `window.open('${urlA()}doc', 'x', '${features}'); true`)
  await expect.poll(() => shown(`${urlA()}doc`, 'document.readyState')).toBe('complete')
  const exposed = "['hub', 'require', 'process', 'ipcRenderer', 'module'].filter((k) => k in window)"
  expect(await inSite(app, `${urlA()}doc`, exposed)).toEqual([])
  const look = await app.evaluate(({ BaseWindow, BrowserWindow }) => {
    const popup = BaseWindow.getAllWindows().find((window) => !(window instanceof BrowserWindow))
    return { visible: popup?.isVisible(), opacity: popup?.getOpacity() }
  })
  expect(look).toEqual({ visible: true, opacity: 1 })
})

test('운영 사이트의 팝업 창 제목은 "[운영] "으로 시작한다', async () => {
  const title = async (): Promise<string | undefined> => (await popups(app))[0]?.title
  await open('P', homeP())
  await popUp(homeP(), `${urlP()}approval`)
  await expect.poll(title).toBe('[운영] 결재')
  await inSite(app, `${urlP()}approval`, "document.title = '바뀐 제목'; true")
  await expect.poll(title).toBe('[운영] 바뀐 제목')
  await inSite(app, homeP(), 'window.popup.close(); true')
  await expect.poll(popupCount).toBe(0)

  // 팝업의 주소로 정한다. 개발 사이트가 띄워도 운영 주소면 표시한다.
  await open('A', homeA())
  await popUp(homeA(), `${urlA()}approval`)
  await expect.poll(title).toBe('결재')
  await inSite(app, homeA(), `window.popup.location.href = '${urlP()}approval'; true`)
  await expect.poll(title).toBe('[운영] 결재')
  await inSite(app, homeA(), `window.popup.location.href = '${urlA()}approval'; true`)
  await expect.poll(title).toBe('결재')
})

test('새 탭 링크가 다른 등록 사이트면 그 사이트 탭이 열린다', async () => {
  await open('A', homeA())
  await inSite(app, homeA(), `window.open('${urlB()}login'); true`)
  await expect.poll(async () => (await state()).tabs.map((tab) => [tab.siteId, tab.url])).toEqual([
    ['A', homeA()],
    ['B', `${urlB()}login`]
  ])
  const { tabs, activeTabId } = await state()
  expect(activeTabId).toBe(tabs[1].id)
  expect(await popupCount()).toBe(0)
})

test('링크는 누르는 방법과 주소에 따라 열리는 곳이 다르다', async () => {
  const links = `${urlA()}links`
  const other = `${urlA()}other`
  const closeAll = async (): Promise<void> => {
    await app.evaluate(({ BaseWindow, BrowserWindow }) =>
      BaseWindow.getAllWindows()
        .filter((window) => !(window instanceof BrowserWindow))
        .forEach((window) => window.destroy())
    )
    await expect.poll(popupCount).toBe(0)
  }
  await open('A', links)

  const urls = async (): Promise<string[]> => (await state()).tabs.map(({ url }) => url)
  const active = async (): Promise<string | undefined> => {
    const { tabs, activeTabId } = await state()
    return tabs.find(({ id }) => id === activeTabId)?.url
  }
  const closeOther = async (): Promise<void> => {
    const opened = (await state()).tabs.find(({ url }) => url === other)!
    await shell.evaluate((id) => window.hub.closeTab(id), opened.id)
    await expect.poll(urls).toEqual([links])
    // 띄운 탭으로 돌아간다.
    expect(await active()).toBe(links)
  }

  await clickIn(app, links, '#blank')
  await expect.poll(urls).toEqual([links, other])
  expect(await active()).toBe(other)
  await closeOther()
  // Ctrl을 누르면 보던 탭에 머문다.
  await clickIn(app, links, '#same', ['control'])
  await expect.poll(urls).toEqual([links, other])
  expect(await active()).toBe(links)
  await closeOther()
  for (const [count, keys] of [[1, []], [2, ['control']]] as const) {
    await clickIn(app, links, '#outside', [...keys])
    await expect.poll(outsideTabs).toBe(count)
    await open('A', links)
  }
  expect(await popupCount()).toBe(0)
  // Shift를 누르면 새 창(new-window)이므로 외부 주소도 앱 안에서 연다.
  await clickIn(app, links, '#same', ['shift'])
  await expect.poll(popupUrls).toEqual([other])
  await closeAll()
  await inSite(app, links, "document.getElementById('outside').href = 'http://localhost:1/shift'; true")
  await clickIn(app, links, '#outside', ['shift'])
  await expect.poll(popupCount).toBe(1)
  expect(await outsideTabs()).toBe(2)
  expect((await natives(app)).opened).toEqual([])
})

test('메일 주소는 메일 프로그램에 넘기고, 웹 주소가 아니면 열지 않는다', async () => {
  await open('A', homeA())
  await inSite(app, homeA(), `window.open('mailto:help@example.com')
    for (const url of ['file:///C:/Windows/win.ini', 'data:text/html,x']) {
      window.open(url)
      window.open(url, 'named')
    }
    true`)
  await expect.poll(async () => (await natives(app)).opened).toEqual(['mailto:help@example.com'])
  await wait()
  expect(await popupCount()).toBe(0)
  await popUp(homeA(), `${urlA()}doc`)
  const toData =
    "Object.assign(document.createElement('a'), { href: 'data:text/html,x' }).click(); true"
  await inSite(app, `${urlA()}doc`, toData)
  await inSite(app, homeA(), toData)
  await wait()
  expect(await popupUrls()).toEqual([`${urlA()}doc`])
  expect((await state()).tabs[0].url).toBe(homeA())
})

test('화면이 만든 blob은 팝업과 같은 화면에서 열리고, 다른 origin의 것은 열리지 않는다', async () => {
  const makeBlob = "URL.createObjectURL(new Blob(['<meta charset=utf-8><title>보고서</title><p>본문</p>'], { type: 'text/html' }))"
  const blobUrl = expect.stringContaining(`blob:${second.url}/`)
  await open('P', homeP())
  // 주소에 사이트 경로가 없어도 운영 표시가 남는다.
  await inSite(app, homeP(), `window.popup = window.open(${makeBlob}, 'sized', 'width=300,height=300'); true`)
  await expect.poll(() => popups(app)).toEqual([{ title: '[운영] 보고서', url: blobUrl }])
  await inSite(app, homeP(), 'window.popup.close(); true')
  await expect.poll(popupCount).toBe(0)
  for (const args of ['', ", 'report'"]) {
    await inSite(app, homeP(), `window.popup = window.open(${makeBlob}${args}); true`)
    await expect
      .poll(async () => (await state()).tabs.slice(1))
      .toMatchObject([{ title: '보고서', url: blobUrl, screenEnv: 'prod' }])
    await inSite(app, homeP(), 'window.popup.close(); true')
    await expect.poll(async () => (await state()).tabs.length).toBe(1)
  }
  await open('A', homeA())
  await inSite(app, homeA(), `for (const name of ['', 'named']) {
      window.open('blob:${second.url}/00000000-0000-0000-0000-000000000000', name)
      window.open('blob:null/00000000-0000-0000-0000-000000000000', name)
    }
    true`)
  await wait()
  expect(await popupCount()).toBe(0)
  expect((await state()).tabs).toHaveLength(2)

  // 개발 탭이 운영 화면으로 이동한 뒤 blob을 열어도 경고 띠가 남는다.
  await open('A', `${urlP()}moved`)
  await inSite(app, `${urlP()}moved`, `setTimeout(() => { location.href = ${makeBlob} }); true`)
  const tab = async (): Promise<unknown> => (await state()).tabs.find(({ siteId }) => siteId === 'A')
  await expect.poll(tab).toMatchObject({
    url: expect.stringContaining(`blob:${second.url}/`),
    screenEnv: 'prod'
  })
})

test('같은 화면의 메일 링크는 메일 프로그램에 한 번만 넘기고 화면은 그대로 둔다', async () => {
  const mail = 'mailto:help@example.com?subject=hi'
  const follow = `Object.assign(document.createElement('a'), { href: '${mail}' }).click(); true`
  await open('A', homeA())
  await inSite(app, homeA(), follow)
  await expect.poll(async () => (await natives(app)).opened).toEqual([mail])
  await inSite(app, homeA(), follow)
  await wait()
  expect((await natives(app)).opened).toEqual([mail])
  expect((await state()).tabs[0].url).toBe(homeA())

  await shell.waitForTimeout(2000)
  await popUp(homeA(), `${urlA()}doc`)
  await inSite(app, `${urlA()}doc`, follow)
  await expect.poll(async () => (await natives(app)).opened).toEqual([mail, mail])
  // iframe이 스스로 이동하는 것은 넘기지 않는다.
  await shell.waitForTimeout(2100)
  await inSite(app, homeA(), `document.body.insertAdjacentHTML('beforeend', '<iframe src="${mail}"></iframe>'); true`)
  await wait()
  expect((await natives(app)).opened).toEqual([mail, mail])
})

test('팝업이 띄운 창에도 같은 규칙을 쓰고, 띄운 팝업이 닫혀도 남는다', async () => {
  await open('A', homeA())
  await popUp(homeA(), `${urlA()}one`)
  await popUp(`${urlA()}one`, `${urlA()}two`, 'two')
  await inSite(app, `${urlA()}two`, `window.open('http://localhost:1/x'); window.open('${urlB()}'); true`)
  await expect.poll(async () => (await state()).tabs.map((tab) => tab.siteId)).toEqual(['A', null, 'B'])
  expect((await natives(app)).opened).toEqual([])
  await inSite(app, `${urlA()}one`, 'setTimeout(() => close()); true')
  await expect.poll(popupUrls).toEqual([`${urlA()}two`])
  // 띄운 탭이 이동해도 팝업은 남는다.
  await open('A', `${urlP()}moved`)
  await wait()
  expect(await popupUrls()).toEqual([`${urlA()}two`])
})

test('탭을 닫거나 사이트를 지우거나 주소를 옮기면 팝업이 모두 닫힌다', async () => {
  const openTwo = async (): Promise<void> => {
    await open('A', homeA())
    await popUp(homeA(), `${urlA()}one`)
    await popUp(`${urlA()}one`, `${urlA()}two`, 'two')
    // 나가지 못하게 막는 팝업은 탭을 닫을 때만 묻고, 사이트를 지우거나 옮길 때는 묻지 않는다.
    await clickIn(app, `${urlA()}two`, 'h1')
    await inSite(app, `${urlA()}two`, "addEventListener('beforeunload', (e) => e.preventDefault()); true")
    expect(await popupCount()).toBe(2)
  }
  const closeTab = (): Promise<void> =>
    shell.evaluate(async () => window.hub.closeTab((await window.hub.getState()).tabs[0].id))
  await openTwo()
  await closeTab()
  expect((await natives(app)).asked).toMatchObject([{ message: '이 화면을 나갈까요?' }])
  expect((await state()).tabs).toHaveLength(1)
  expect(await popupUrls()).toContain(`${urlA()}two`)
  expect(await inSite(app, `${urlA()}two`, '1')).toBe(1)
  await stubNatives(app, 1)
  await closeTab()
  await expect.poll(popupCount).toBe(0)
  expect((await state()).tabs).toEqual([])
  await stubNatives(app, 0)

  await openTwo()
  const moved = `${second.url}/aaa/`
  const updated = await shell.evaluate(async (url) => {
    const { id, order: _order, ...site } = (await window.hub.getState()).sites[0]
    return window.hub.updateSite(id, { ...site, url })
  }, moved)
  expect(updated).toMatchObject({ ok: true })
  expect(await popupCount()).toBe(0)
  expect((await natives(app)).asked).toEqual([])

  await open('A', `${moved}home`)
  await popUp(`${moved}home`, `${moved}one`)
  expect(await shell.evaluate(() => window.hub.deleteSite('A'))).toMatchObject({ ok: true })
  expect(await popupCount()).toBe(0)
})

test('팝업에서 Ctrl+W는 팝업만 닫고, Ctrl+R은 팝업만 새로고침하고, Ctrl+K는 검색을 연다', async () => {
  await open('A', homeA())
  await popUp(homeA(), `${urlA()}one`)
  await inSite(app, homeA(), 'window.marker = 1')
  await inSite(app, `${urlA()}one`, 'window.marker = 1')
  await pressIn(app, `${urlA()}one`, 'R', ['control'])
  await expect.poll(() => shown(`${urlA()}one`, 'String(window.marker)')).toBe('undefined')
  expect(await inSite(app, homeA(), 'window.marker')).toBe(1)
  await pressIn(app, `${urlA()}one`, 'K', ['control'])
  await expect(shell.getByRole('dialog', { name: '사이트 검색' })).toBeVisible()
  // 검색 창이 열려 있어도 팝업은 닫을 수 있다.
  await pressIn(app, `${urlA()}one`, 'W', ['control'])
  await expect.poll(popupCount).toBe(0)
  expect((await state()).tabs).toHaveLength(1)
})

test('팝업이 나가기를 막으면 묻고, 머무르기를 고르면 닫지 않는다', async () => {
  await open('A', homeA())
  await popUp(homeA(), `${urlA()}one`)
  await clickIn(app, `${urlA()}one`, 'h1')
  await inSite(app, `${urlA()}one`, "addEventListener('beforeunload', (e) => e.preventDefault()); true")
  await pressIn(app, `${urlA()}one`, 'W', ['control'])
  await expect.poll(async () => (await natives(app)).asked).toMatchObject([{ message: '이 화면을 나갈까요?' }])
  expect(await popupCount()).toBe(1)
})

test('로그인 팝업에는 계정이 1개면 채우고, 여러 개면 채우지도 띠를 보이지도 않는다', async () => {
  const login = `${urlA()}login`
  await saveAccount('userA')
  await open('A', homeA())
  await popUp(homeA(), login)
  await expect.poll(() => values(login)).toEqual(['userA', PASSWORD])
  // 다른 사이트의 로그인 화면으로 가면 채우지 않는다.
  await inSite(app, homeA(), `window.popup.location.href = '${urlB()}login'; true`)
  await expect.poll(popupUrls).toEqual([`${urlB()}login`])
  await wait()
  expect(await values(`${urlB()}login`)).toEqual(['', ''])

  await saveAccount('userB')
  await inSite(app, homeA(), `window.popup.location.href = '${login}'; true`)
  await expect.poll(popupUrls).toEqual([login])
  await wait()
  expect(await values(login)).toEqual(['', ''])
  await expect(choiceBar()).toHaveCount(0)
})

for (const name of ['login', 'login-close']) {
  test(`팝업에서 로그인하면 창이 닫혀도 띄운 탭에서 저장을 묻는다: ${name}`, async () => {
    await open('A', homeA())
    await popUp(homeA(), `${urlA()}${name}`)
    await signIn(`${urlA()}${name}`, 'userA')
    if (name === 'login') {
      await expect.poll(popupUrls).toEqual([urlA()])
      await inSite(app, homeA(), 'window.popup.close(); true')
    }
    await expect.poll(popupCount).toBe(0)
    await expect(saveBar()).toContainText('userA')
    await saveBar().getByRole('button', { name: '저장' }).click()
    await expect.poll(() => shell.evaluate(() => window.hub.hasAccounts('A'))).toBe(true)
  })
}

test('임시 탭의 팝업은 로그인 공간을 같이 쓰고, 등록한 사이트의 계정은 쓰지 않는다', async () => {
  const temp = `${second.url}/temp/home`
  const login = `${second.url}/temp/login`
  await saveAccount('userA')
  await shell.evaluate((url) => window.hub.submitAddress(url), temp)
  await expect.poll(() => shown(temp, 'document.readyState')).toBe('complete')
  await popUp(temp, login)
  await signIn(login, 'userX')
  const who = "document.getElementById('who')?.textContent"
  await expect.poll(popupUrls).toEqual([`${second.url}/temp/`])
  await inSite(app, temp, 'setTimeout(() => location.reload()); true')
  await expect.poll(() => shown(temp, who)).toBe('userX')
  await expect(saveBar()).toHaveCount(0)
  // 등록한 사이트의 로그인 화면을 띄워도 계정을 쓰지 않는다.
  await popUp(temp, `${urlA()}login`, 'other')
  await wait()
  expect(await values(`${urlA()}login`)).toEqual(['', ''])
})

test('새 창을 탭으로 옮기면 쓰던 내용과 띄운 화면과의 연결이 남는다', async () => {
  await open('A', homeA())
  await inSite(app, homeA(), OPEN_APPROVAL)
  const approval = `${urlA()}approval`
  await expect.poll(popupUrls).toEqual([approval])
  await inSite(app, approval, "window.draft = '쓰던 글'; document.title = '결재 상신'; true")
  await moveToTab(app)
  await expect.poll(popupCount).toBe(0)

  const { tabs, activeTabId } = await state()
  expect(tabs.map(({ siteId, url }) => [siteId, url])).toEqual([
    ['A', homeA()],
    ['A', approval]
  ])
  expect(activeTabId).toBe(tabs[1].id)
  const kept = "[window.draft, document.getElementById('method').textContent, window.opener !== null].join()"
  expect(await inSite(app, approval, kept)).toBe('쓰던 글,POST,true')
  await expect.poll(() => shown(approval, 'document.visibilityState')).toBe('visible')
  // 공통 업무 사이트의 탭이어도 탭 줄에 화면 제목으로 보인다.
  const bar = shell.getByRole('navigation', { name: '열린 탭' })
  await expect(bar.getByText('결재 상신', { exact: true })).toBeVisible()

  // 사이트를 다시 열면 원래 탭이다. 원래 탭을 닫아도 옮긴 탭은 남는다.
  await shell.evaluate(() => window.hub.openSite('A'))
  expect((await state()).activeTabId).toBe(tabs[0].id)
  await shell.evaluate((id) => window.hub.closeTab(id), tabs[0].id)
  expect((await state()).tabs.map(({ url }) => url)).toEqual([approval])

  // 옮긴 탭의 단축키는 탭의 것이고, 띄우는 새 창도 같은 로그인을 쓴다.
  await shell.evaluate((id) => window.hub.activateTab(id), tabs[1].id)
  await popUp(approval, `${urlA()}one`)
  await pressIn(app, approval, 'W', ['control'])
  await expect.poll(async () => (await state()).tabs.length).toBe(0)
  await expect.poll(popupCount).toBe(0)
})

test('임시 탭의 새 창을 옮겨도 로그인이 이어지고, 화면이 스스로 닫히면 탭도 닫힌다', async () => {
  const temp = `${second.url}/temp/`
  await shell.evaluate((url) => window.hub.submitAddress(url), temp)
  await expect.poll(() => shown(temp, 'document.readyState')).toBe('complete')
  await inSite(app, temp, "document.cookie = 'login=yes; path=/'; true")
  const child = `${second.url}/child/`
  await popUp(temp, child)
  await moveToTab(app)
  await expect.poll(popupCount).toBe(0)
  const [first] = (await state()).tabs
  await shell.evaluate((id) => window.hub.closeTab(id), first.id)
  expect(await inSite(app, child, 'document.cookie')).toContain('login=yes')
  const next = `${second.url}/next/`
  // 옮긴 화면의 창 이름이 pop이라, 같은 이름을 쓰면 자기 화면이 이동한다.
  await popUp(child, next, 'pop2')
  expect(await inSite(app, next, 'document.cookie')).toContain('login=yes')
  await inSite(app, child, 'setTimeout(() => window.close()); true')
  await expect.poll(async () => (await state()).tabs.length).toBe(0)
})

test('사이트를 지우면 옮겨 온 탭도 닫힌다', async () => {
  await open('A', homeA())
  await popUp(homeA(), `${urlA()}one`)
  await moveToTab(app)
  await expect.poll(async () => (await state()).tabs.length).toBe(2)
  await shell.evaluate(() => window.hub.deleteSite('A'))
  await expect.poll(async () => (await state()).tabs.length).toBe(0)
})

test('페이지가 새 창의 크기와 자리를 바꿀 수 있다', async () => {
  await open('A', homeA())
  await popUp(homeA(), `${urlA()}one`)
  expect(await inSite(app, `${urlA()}one`, '[innerWidth, innerHeight].join()')).toBe('500,400')
  await inSite(app, `${urlA()}one`, 'resizeTo(700, 600); true')
  await expect.poll(() => shown(`${urlA()}one`, '[outerWidth, outerHeight].join()')).toBe('700,600')
})

test('앱 창을 닫으면 팝업도 닫히고 앱이 끝난다', async () => {
  await shell.evaluate(async () => window.hub.setAlerts({ ...(await window.hub.getAlerts()), keepInTray: false }))
  await open('A', homeA())
  await popUp(homeA(), `${urlA()}one`)
  const ended = app.waitForEvent('close', { timeout: 10_000 })
  await app
    .evaluate(({ BrowserWindow }) => {
      const isShell = ({ webContents }: Electron.BrowserWindow): boolean =>
        webContents.getURL().endsWith('/renderer/index.html')
      setImmediate(() => BrowserWindow.getAllWindows().find(isShell)?.close())
    })
    .catch(() => undefined)
  await ended
})
