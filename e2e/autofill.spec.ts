import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { clickIn, inSite, launchApp, pressIn, typeInto } from './helpers'

const PASSWORD = 'p@ss-비밀-1'

let first: Fixture
let second: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const urlA = (): string => `${first.url}/aaa/`
const urlB = (): string => `${first.url}/bbb/`
const urlC = (): string => `${second.url}/aaa/`

function savedSite(id: string, url: string, order: number): object {
  const flags = { favorite: false, notify: false, autoOpen: false }
  return { id, name: id, url, scope: '', project: null, env: 'dev', color: 'navy', order, ...flags }
}

test.beforeEach(async () => {
  first = await startFixture(0)
  second = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const sites = [savedSite('A', urlA(), 0), savedSite('B', urlB(), 1), savedSite('C', urlC(), 2)]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await Promise.all([first.close(), second.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const saveBar = (): Locator => shell.getByRole('region', { name: '계정 저장' })
const choiceBar = (): Locator => shell.getByRole('region', { name: '계정 고르기' })
const shown = (url: string, js: string): Promise<unknown> => inSite(app, url, js).catch(() => null)
const wait = (): Promise<void> => shell.waitForTimeout(600)

async function open(id: string, url: string): Promise<void> {
  await shell.evaluate(([siteId, to]) => window.hub.openSite(siteId, to), [id, url] as const)
  await expect.poll(() => shown(url, 'document.readyState')).toBe('complete')
}

const VALUES = "['id', 'pw'].map((name) => document.querySelector(`[name=${name}]`)?.value ?? null)"
const values = (url: string): Promise<unknown> => shown(url, VALUES)

const typeIn = (url: string, name: string, text: string): Promise<void> =>
  typeInto(app, url, name, text)
const click = (url: string, selector: string): Promise<void> => clickIn(app, url, selector)

async function signIn(url: string, user: string, password = PASSWORD): Promise<void> {
  await expect.poll(() => shown(url, "document.querySelector('[name=pw]') !== null")).toBe(true)
  await typeIn(url, 'id', user)
  await typeIn(url, 'pw', password)
  await click(url, 'button')
}

async function saveAccount(id: string, url: string, user: string): Promise<void> {
  await open(id, `${url}login`)
  await signIn(`${url}login`, user)
  await saveBar().getByRole('button', { name: '저장' }).click()
  await expect(saveBar()).toHaveCount(0)
}

test('저장한 계정은 그 사이트 로그인 화면에만 채워진다', async () => {
  await saveAccount('A', urlA(), 'userA')
  await open('A', `${urlA()}login`)
  await expect.poll(() => values(`${urlA()}login`)).toEqual(['userA', PASSWORD])
  await open('B', `${urlB()}login`)
  await open('C', `${urlC()}login`)
  await wait()
  expect(await values(`${urlB()}login`)).toEqual(['', ''])
  expect(await values(`${urlC()}login`)).toEqual(['', ''])
})

test('A 탭이 다른 사이트의 로그인 화면으로 이동하면 채우지 않는다', async () => {
  await saveAccount('A', urlA(), 'userA')
  for (const url of [`${urlB()}login`, `${urlC()}login`]) {
    await open('A', url)
    await wait()
    expect(await values(url)).toEqual(['', ''])
    await signIn(url, 'other')
    await wait()
    expect((await state()).savePrompt).toBeNull()
  }
})

test('로그인하면 저장 제안이 뜨고, 저장하면 다음 로그인 화면에 채워진다', async () => {
  await open('A', `${urlA()}login`)
  await signIn(`${urlA()}login`, 'userA')
  await expect(saveBar()).toContainText('계정을 저장할까요?')
  await expect(saveBar()).toContainText('userA · A (개발)')
  const who = "document.getElementById('who')?.textContent"
  await expect.poll(() => shown(urlA(), who)).toBe('userA')
  const current = await state()
  expect(current.savePrompt).toEqual({
    id: expect.any(String),
    siteId: 'A',
    username: 'userA',
    kind: 'new'
  })
  expect(JSON.stringify(current)).not.toContain(PASSWORD)

  await saveBar().getByRole('button', { name: '저장' }).click()
  await expect(saveBar()).toHaveCount(0)
  // 띠는 파일을 다 쓰기 전에 사라진다.
  const saved = (): Promise<string> =>
    readFile(join(userData, 'accounts.json'), 'utf8').catch(() => '[]')
  await expect
    .poll(async () => JSON.parse(await saved()) as unknown)
    .toMatchObject([{ siteId: 'A', label: 'userA', username: 'userA' }])
  expect(await saved()).not.toContain(PASSWORD)

  await open('A', `${urlA()}login`)
  await expect.poll(() => values(`${urlA()}login`)).toEqual(['userA', PASSWORD])

  // 같은 값이면 묻지 않고, 비밀번호가 다르면 바꿀지 묻는다.
  await signIn(`${urlA()}login`, 'userA')
  await wait()
  await expect(saveBar()).toHaveCount(0)
  await open('A', `${urlA()}login`)
  await signIn(`${urlA()}login`, 'userA', 'new-pw')
  await expect(saveBar()).toContainText('비밀번호를 바꿀까요?')
  await saveBar().getByRole('button', { name: '저장' }).click()
  await open('A', `${urlA()}login`)
  await expect.poll(() => values(`${urlA()}login`)).toEqual(['userA', 'new-pw'])
})

test('저장하지 않겠다고 답하거나 탭을 닫으면 저장하지 않는다', async () => {
  await open('A', `${urlA()}login`)
  await signIn(`${urlA()}login`, 'userA')
  await saveBar().getByRole('button', { name: '아니요' }).click()
  await expect(saveBar()).toHaveCount(0)
  await open('A', `${urlA()}login`)
  await signIn(`${urlA()}login`, 'userA')
  await expect(saveBar()).toBeVisible()
  const { savePrompt, activeTabId } = await state()
  await shell.evaluate((id) => window.hub.closeTab(id!), activeTabId)
  await expect(saveBar()).toHaveCount(0)
  const late = await shell.evaluate((id) => window.hub.answerSavePrompt(id, true), savePrompt!.id)
  expect(late).toMatchObject({ ok: false })
  expect(await shell.evaluate(() => window.hub.hasAccounts('A'))).toBe(false)
})

test('로그인 버튼은 자동으로 눌리지 않는다', async () => {
  await saveAccount('A', urlA(), 'userA')
  await open('A', `${urlA()}login`)
  await expect.poll(() => values(`${urlA()}login`)).toEqual(['userA', PASSWORD])
  await wait()
  expect((await state()).tabs[0].url).toBe(`${urlA()}login`)
  await expect(saveBar()).toHaveCount(0)
})

test('계정이 여러 개면 띠에서 고른 계정을 채운다', async () => {
  const login = `${urlA()}login`
  await saveAccount('A', urlA(), 'userA')
  await saveAccount('A', urlA(), 'userB')
  await open('A', login)
  await expect(choiceBar().getByRole('button')).toHaveText(['userA', 'userB', ''])
  await wait()
  expect(await values(login)).toEqual(['', ''])
  await choiceBar().getByRole('button', { name: 'userB' }).click()
  await expect.poll(() => values(login)).toEqual(['userB', PASSWORD])
  await choiceBar().getByRole('button', { name: 'userA' }).click()
  await expect.poll(() => values(login)).toEqual(['userA', PASSWORD])

  await shell.evaluate(() => window.hub.activateTab(null))
  await expect(choiceBar()).toHaveCount(0)
  await open('A', login)
  await choiceBar().getByRole('button', { name: '계정 고르기 닫기' }).click()
  await expect(choiceBar()).toHaveCount(0)
  await open('A', login)
  await expect(choiceBar()).toBeVisible()
  await open('A', urlA())
  await expect(choiceBar()).toHaveCount(0)
})

test('회원 유형을 고른 뒤 나타나는 입력칸을 채운다', async () => {
  const login = `${urlA()}login-member`
  await saveAccount('A', urlA(), 'userA')
  await open('A', login)
  await wait()
  expect(await values(login)).toEqual(['', ''])
  await inSite(app, login, "document.getElementById('second').click()")
  await expect.poll(() => values(login)).toEqual(['userA', PASSWORD])
})

test("'#/login' 화면도 채우고, 로그인하면 저장을 제안한다", async () => {
  const spa = `${urlA()}spa`
  await open('A', `${spa}#/login`)
  await signIn(spa, 'userA')
  await saveBar().getByRole('button', { name: '저장' }).click()
  await expect.poll(() => shown(spa, "document.getElementById('done') !== null")).toBe(true)
  await inSite(app, spa, "location.hash = '#/login'")
  await expect.poll(() => values(spa)).toEqual(['userA', PASSWORD])
})

test('주소만 바뀌어도 계정 고르기 띠가 남아 있는 로그인 화면을 따라간다', async () => {
  const login = `${urlA()}login`
  await saveAccount('A', urlA(), 'userA')
  await saveAccount('A', urlA(), 'userB')
  await open('A', login)
  await expect(choiceBar()).toBeVisible()
  await inSite(app, login, "history.pushState(null, '', '?step=2')")
  await expect.poll(async () => (await state()).tabs[0].url).toBe(`${login}?step=2`)
  await expect(choiceBar()).toBeVisible()
})

test('주소가 같은 이동에도 계정 고르기 띠가 남고 고른 계정을 채운다', async () => {
  const login = `${urlA()}login`
  await saveAccount('A', urlA(), 'userA')
  await saveAccount('A', urlA(), 'userB')
  await open('A', `${login}#`)
  await expect(choiceBar()).toBeVisible()
  const link = `document.body.insertAdjacentHTML('beforeend', '<a href="#">위로</a>');
    document.querySelector('a').click()`
  for (const js of ["history.replaceState(null, '', location.href)", link]) {
    await inSite(app, login, js)
    await wait()
    await expect(choiceBar()).toBeVisible()
  }
  await choiceBar().getByRole('button', { name: 'userB' }).click()
  await expect.poll(() => values(login)).toEqual(['userB', PASSWORD])
})

test('채우는 동안 다른 사이트의 주소가 되면 비밀번호를 넣지 않는다', async () => {
  await saveAccount('A', urlA(), 'userA')
  // 채우자마자 주소가 바뀌므로 원래 주소가 열리기를 기다리지 않는다.
  await shell.evaluate((url) => window.hub.openSite('A', url), `${urlA()}hijack`)
  await expect.poll(() => values(`${urlB()}login`)).toEqual(['userA', ''])
  await wait()
  expect(await values(`${urlB()}login`)).toEqual(['userA', ''])
})

test('입력칸을 계속 새로 만드는 화면을 끝없이 채우지 않는다', async () => {
  await saveAccount('A', urlA(), 'userA')
  await open('A', `${urlA()}redraw`)
  await shell.waitForTimeout(1500)
  // 처음 한 번, 아이디와 비밀번호를 채우며 한 번씩.
  expect(await shown(`${urlA()}redraw`, 'window.draws')).toBe(3)
})

test('사용자가 누르지 않은 제출에는 묻지 않는다', async () => {
  const login = `${urlA()}login`
  await open('A', login)
  await inSite(
    app,
    login,
    `document.querySelector('[name=id]').value = 'forged'
     document.querySelector('[name=pw]').value = 'forged'
     document.querySelector('form').addEventListener('submit', (event) => event.preventDefault())
     document.querySelector('button').click()
     document.querySelector('form').requestSubmit()`
  )
  await wait()
  await expect(saveBar()).toHaveCount(0)
})

test('거절한 값은 같은 화면에서 다시 묻지 않고, 다른 값은 묻는다', async () => {
  const login = `${urlA()}login`
  await open('A', login)
  await inSite(app, login, "addEventListener('submit', (event) => event.preventDefault())")
  await signIn(login, 'userA')
  await saveBar().getByRole('button', { name: '아니요' }).click()
  await expect(saveBar()).toHaveCount(0)
  // 클릭과 submit을 한 번으로 보는 1초가 지난 뒤에 다시 누른다.
  await shell.waitForTimeout(1200)
  await click(login, 'button')
  await wait()
  await expect(saveBar()).toHaveCount(0)
  await shell.waitForTimeout(600)
  await signIn(login, 'userB')
  await expect(saveBar()).toContainText('userB')
})

test('execCommand로 넣은 값을 스크립트로 제출해도 묻지 않는다', async () => {
  const login = `${urlA()}login`
  await open('A', login)
  const forged = await inSite(
    app,
    login,
    `addEventListener('submit', (event) => event.preventDefault())
     for (const name of ['id', 'pw']) {
       document.querySelector('[name=' + name + ']').focus()
       document.execCommand('insertText', false, 'forged')
     }
     document.querySelector('form').requestSubmit()
     ;[${VALUES}, navigator.userActivation.hasBeenActive]`
  )
  // 값이 실제로 들어갔고 사용자 동작은 없었어야 이 시험에 뜻이 있다.
  expect(forged).toEqual([['forged', 'forged'], false])
  await wait()
  await expect(saveBar()).toHaveCount(0)
})

for (const name of ['login-script-late', 'login-request-late']) {
  test(`버튼을 누르고 몇 초 뒤에 제출하는 화면도 저장을 제안한다: ${name}`, async () => {
    await open('A', `${urlA()}${name}`)
    await signIn(`${urlA()}${name}`, 'userA')
    await expect(saveBar()).toContainText('userA', { timeout: 10_000 })
  })
}

for (const name of ['login-script', 'login-request']) {
  test(`버튼의 처리에서 스크립트로 제출하는 화면도 저장을 제안한다: ${name}`, async () => {
    await open('A', `${urlA()}${name}`)
    await signIn(`${urlA()}${name}`, 'userA')
    await expect(saveBar()).toContainText('userA')
  })
}

test('입력하던 비밀번호를 덮어쓰지 않고, 지워도 다시 채우지 않는다', async () => {
  const login = `${urlA()}login`
  await saveAccount('A', urlA(), 'userA')
  await open('A', login)
  await expect.poll(() => values(login)).toEqual(['userA', PASSWORD])
  await inSite(app, login, "document.querySelector('[name=pw]').select()")
  await pressIn(app, login, 'Backspace')
  await expect.poll(() => values(login)).toEqual(['userA', ''])
  await inSite(app, login, "document.querySelector('form').style.display = 'none'")
  await wait()
  await inSite(app, login, "document.querySelector('form').style.display = ''")
  await wait()
  expect(await values(login)).toEqual(['userA', ''])
  await typeIn(login, 'pw', 'typing')
  await inSite(app, login, "history.pushState(null, '', '?again')")
  await wait()
  expect(await values(login)).toEqual(['userA', 'typing'])
})

test('Enter로 로그인해도 저장을 제안한다', async () => {
  const login = `${urlA()}login`
  await open('A', login)
  await typeIn(login, 'id', 'userA')
  await typeIn(login, 'pw', PASSWORD)
  await app.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find((c) => c.getURL().startsWith(url))
    for (const type of ['keyDown', 'char', 'keyUp'] as const) {
      contents?.sendInputEvent({ type, keyCode: 'Enter' })
    }
  }, login)
  await expect(saveBar()).toContainText('userA')
})

test('비밀번호 칸이 2개이면 채우지도 묻지도 않는다', async () => {
  await saveAccount('A', urlA(), 'userA')
  const signup = `${urlA()}signup`
  await open('A', signup)
  await wait()
  expect(await values(signup)).toEqual(['', ''])
  await signIn(signup, 'newbie')
  await wait()
  await expect(saveBar()).toHaveCount(0)
})

/** 주소가 url로 시작하는 frame에서 실행한다. 아직 없으면 null이다. */
const inFrame = (url: string, js: string): Promise<unknown> =>
  app
    .evaluate(
      ({ webContents }, { url, js }) =>
        webContents
          .getAllWebContents()
          .flatMap((contents) => contents.mainFrame.framesInSubtree)
          .find((frame) => frame.url.startsWith(url))
          ?.executeJavaScript(js) ?? null,
      { url, js }
    )
    .catch(() => null)

const CODE_VALUES =
  "['id', 'pw', 'usersms'].map((name) => document.querySelector(`[name=${name}]`)?.value ?? null)"

/** 바깥 화면의 좌표로 바꿔 frame 안의 요소를 누른다. */
async function clickInFrame(top: string, frame: string, selector: string): Promise<void> {
  const point = (await inFrame(
    frame,
    `(() => { const outer = window.frameElement.getBoundingClientRect()
      const box = document.querySelector('${selector}').getBoundingClientRect()
      return { x: Math.round(outer.x + box.x + box.width / 2), y: Math.round(outer.y + box.y + box.height / 2) } })()`
  )) as { x: number; y: number }
  await app.evaluate(
    ({ webContents }, { top, point }) => {
      const contents = webContents.getAllWebContents().find((c) => c.getURL().startsWith(top))
      for (const type of ['mouseDown', 'mouseUp'] as const) {
        contents?.sendInputEvent({ type, button: 'left', clickCount: 1, ...point })
      }
    },
    { top, point }
  )
}

test('frameset 안의 로그인은 저장을 제안하고, 인증번호는 두고 채운다', async () => {
  const top = `${urlA()}frameset`
  const login = `${urlA()}login-code`
  await open('A', top)
  await expect.poll(() => inFrame(login, CODE_VALUES)).toEqual(['', '', ''])
  const typed = `['userA', '${PASSWORD}', '123456'].forEach((value, index) => {
    document.querySelectorAll('input')[index].value = value })`
  await inFrame(login, typed)
  await clickInFrame(top, login, 'span')
  await saveBar().getByRole('button', { name: '저장' }).click()
  await expect(saveBar()).toHaveCount(0)

  await open('A', top)
  await expect.poll(() => inFrame(login, CODE_VALUES)).toEqual(['userA', PASSWORD, ''])
  expect(await inFrame(login, 'typeof require + typeof process')).toBe('undefinedundefined')
})

test('iframe은 감싼 화면이 같은 사이트일 때만 채운다', async () => {
  await saveAccount('A', urlA(), 'userA')
  const login = `${urlA()}login`
  const value = "document.querySelector('[name=pw]').value"
  await open('A', `${urlA()}framed`)
  await expect.poll(() => inFrame(login, value)).toBe(PASSWORD)

  await open('A', `${urlA()}sandboxed`)
  await expect.poll(() => inFrame(login, value)).not.toBeNull()
  await wait()
  expect(await inFrame(login, value)).toBe('')

  // 다른 출처의 화면과, 같은 출처의 다른 사이트 화면.
  for (const host of [`${second.url}/other/`, urlB()]) {
    await open('A', `${host}embed?src=${encodeURIComponent(login)}`)
    await expect.poll(() => inFrame(login, value)).not.toBeNull()
    await wait()
    expect(await inFrame(login, value)).toBe('')
  }
})

test('임시 탭이 등록한 사이트의 주소로 가면 채우지도 묻지도 않는다', async () => {
  const url = `${second.url}/other/login`
  await shell.evaluate((address) => window.hub.submitAddress(address), url)
  await expect.poll(() => shown(url, 'document.readyState')).toBe('complete')
  expect((await state()).tabs[0].siteId).toBeNull()
  await signIn(url, 'userX')
  await wait()
  await expect(saveBar()).toHaveCount(0)
})

test('사이트 화면에는 앱이나 계정을 다루는 API가 없다', async () => {
  await open('A', urlA())
  const exposed = "['hub', 'require', 'process', 'ipcRenderer', 'module'].filter((k) => k in window)"
  expect(await inSite(app, urlA(), exposed)).toEqual([])
})

const listedA = (): Promise<readonly { id: string }[]> =>
  shell.evaluate(async () => {
    const result = await window.hub.listAccounts('A')
    return result.ok ? result.value : []
  })

async function saveByHand(label: string, id?: string): Promise<string> {
  const input = { id, siteId: 'A', label, username: 'userA', password: id ? '' : PASSWORD }
  const saved = await shell.evaluate((value) => window.hub.saveAccount(value), input)
  if (!saved.ok) throw new Error(saved.reason)
  return saved.value.id
}

test('바꿀지 묻는 띠에는 표시 이름과 아이디가 함께 나온다', async () => {
  await saveAccount('A', urlA(), 'userA')
  // 띠는 파일에 다 쓰기 전에 닫힌다.
  await expect.poll(async () => (await listedA()).length).toBe(1)
  const [listed] = await listedA()
  await saveByHand('일반 사용자', listed.id)
  await open('A', `${urlA()}login`)
  await signIn(`${urlA()}login`, 'userA', 'new-pw')
  await expect(saveBar()).toContainText('일반 사용자 (userA) · A (개발)')
})

test('계정을 손으로 추가하거나 지우면 그 아이디의 저장 제안이 사라진다', async () => {
  const login = `${urlA()}login`
  await open('A', login)
  await signIn(login, 'userA')
  await expect(saveBar()).toBeVisible()
  // 제출 뒤의 이동이 끝나기 전에 다시 열면, 늦게 온 이동이 로그인 화면을 덮는다.
  const who = "document.getElementById('who')?.textContent"
  await expect.poll(() => shown(urlA(), who)).toBe('userA')
  const id = await saveByHand('')
  await expect(saveBar()).toHaveCount(0)

  await open('A', login)
  await signIn(login, 'userA', 'new-pw')
  await expect(saveBar()).toContainText('비밀번호를 바꿀까요?')
  await shell.evaluate((accountId) => window.hub.deleteAccount(accountId), id)
  await expect(saveBar()).toHaveCount(0)
})
