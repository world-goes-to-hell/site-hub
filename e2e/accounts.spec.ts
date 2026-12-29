import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { clickIn, inSite, launchApp, pressIn, typeInto } from './helpers'

const PASSWORD = 'p@ss-비밀-1'
const HIDDEN_FORMATS = [
  'ExcludeClipboardContentFromMonitorProcessing',
  'CanIncludeInClipboardHistory',
  'CanUploadToCloudClipboard'
]

let dev: Fixture
let prod: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const urlA = (): string => `${dev.url}/aaa/`
const urlP = (): string => `${prod.url}/aaa/`
const loginA = (): string => `${urlA()}login`
const clearedMark = (): string => join(userData, 'clipboard-cleared')

function savedSite(id: string, url: string, env: 'dev' | 'prod', order: number): object {
  const flags = { favorite: false, notify: false, autoOpen: false }
  const place = { url, scope: '', project: 'ATLAS', env, order }
  return { id, name: '홈페이지', color: 'navy', ...flags, ...place }
}

/** 시험이 사용자의 클립보드를 건드리지 않도록 앱의 클립보드를 메모리의 것으로 바꾼다. */
async function fakeClipboard(): Promise<void> {
  const replaced = await app.evaluate(({ clipboard }, mark) => {
    const held = { text: '', types: [] as string[] }
    const fake: Partial<typeof clipboard> = {
      async write([item]) {
        held.types = [...item.types]
        held.text = await (await item.getType<'text/plain'>('text/plain')).text()
      },
      async writeText(text) {
        held.types = ['text/plain']
        held.text = text
      },
      // 종료가 지우기를 기다리는지 보려고 늦게 답한다.
      readText: () => new Promise((resolve) => setTimeout(() => resolve(held.text), 300)),
      clear() {
        held.text = ''
        held.types = []
        process.getBuiltinModule('node:fs').writeFileSync(mark, 'cleared')
      }
    }
    Object.assign(clipboard, fake)
    Object.assign(globalThis, { heldClipboard: held })
    return Object.entries(fake).every(([name, method]) => Reflect.get(clipboard, name) === method)
  }, clearedMark())
  expect(replaced).toBe(true)
}

const copied = (): Promise<{ text: string; types: string[] }> =>
  app.evaluate(() => Reflect.get(globalThis, 'heldClipboard') as { text: string; types: string[] })

test.beforeEach(async () => {
  dev = await startFixture(0)
  prod = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const sites = [savedSite('A', urlA(), 'dev', 0), savedSite('P', urlP(), 'prod', 1)]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
  await fakeClipboard()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await Promise.all([dev.close(), prod.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const keyButton = (): Locator => shell.getByRole('button', { name: '계정 관리' })
const dialog = (name = '계정 관리'): Locator => shell.getByRole('dialog', { name, exact: true })
const confirm = (): Locator => shell.getByRole('dialog', { name: /계정을 삭제할까요/ })
const rows = (): Locator => dialog().getByRole('listitem')
const row = (text: string): Locator => rows().filter({ hasText: text })
const choiceBar = (): Locator => shell.getByRole('region', { name: '계정 고르기' })
const shown = (url: string, js: string): Promise<unknown> => inSite(app, url, js).catch(() => null)

const VALUES = "['id', 'pw'].map((name) => document.querySelector(`[name=${name}]`)?.value ?? null)"
const values = (url: string): Promise<unknown> => shown(url, VALUES)

const visibleViews = (): Promise<boolean[]> =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].contentView.children.map((view) => view.getVisible())
  )

async function open(id: string, url: string): Promise<void> {
  await shell.evaluate(([siteId, to]) => window.hub.openSite(siteId, to), [id, url] as const)
  await expect.poll(() => shown(url, 'document.readyState')).toBe('complete')
}

async function add(siteId: string, username: string, label = ''): Promise<string> {
  const saved = await shell.evaluate((input) => window.hub.saveAccount(input), {
    siteId,
    label,
    username,
    password: PASSWORD
  })
  if (!saved.ok) throw new Error(saved.reason)
  return saved.value.id
}

async function openDialog(): Promise<void> {
  await keyButton().click()
  await expect(dialog()).toBeVisible()
}

async function fillForm(form: Locator, username: string, password: string): Promise<void> {
  await form.getByLabel('아이디', { exact: true }).fill(username)
  await form.getByLabel('비밀번호', { exact: true }).fill(password)
  await form.getByRole('button', { name: '저장' }).click()
}

test('계정 관리 버튼은 사이트와 등록하지 않은 주소의 탭에서 보이고, 홈에서는 보이지 않는다', async () => {
  await expect(keyButton()).toHaveCount(0)
  await open('A', urlA())
  await expect(keyButton()).toBeVisible()
  await openDialog()
  await expect(keyButton()).toHaveAttribute('aria-expanded', 'true')
  await dialog().getByRole('button', { name: '취소' }).click()
  await expect(dialog()).toHaveCount(0)

  const temp = `${dev.url.replace('127.0.0.1', 'localhost')}/other/`
  await shell.evaluate((address) => window.hub.submitAddress(address), temp)
  await expect.poll(async () => (await state()).tabs.length).toBe(2)
  await expect(keyButton()).toBeVisible()
  await shell.evaluate(() => window.hub.activateTab(null))
  await expect(keyButton()).toHaveCount(0)
})

test('계정이 없으면 추가 양식이 보이고, 저장하면 목록에 암호화해 남는다', async () => {
  await open('A', urlA())
  await openDialog()
  await expect(dialog()).toContainText('저장한 계정이 없습니다.')
  await expect(dialog().getByRole('group', { name: '대상 사이트' })).toContainText('개발')
  await expect.poll(visibleViews).toEqual([false])
  await fillForm(dialog(), 'userA', PASSWORD)
  await expect(rows()).toHaveCount(1)

  await dialog().getByRole('button', { name: '계정 추가' }).click()
  const form = dialog('계정 추가')
  await form.getByLabel('표시 이름').fill('관리자')
  await fillForm(form, 'admin01', PASSWORD)
  await expect(rows()).toHaveCount(2)
  await expect(row('admin01')).toContainText('관리자')
  const file = await readFile(join(userData, 'accounts.json'), 'utf8')
  expect(JSON.parse(file)).toMatchObject([
    { siteId: 'A', label: 'userA', username: 'userA' },
    { siteId: 'A', label: '관리자', username: 'admin01' }
  ])
  expect(file).not.toContain(PASSWORD)

  await dialog().getByRole('button', { name: '닫기', exact: true }).click()
  await expect.poll(visibleViews).toEqual([true])
})

test('여러 계정 중 고른 것이 채워진다', async () => {
  await add('A', 'userA')
  await add('A', 'userB')
  await open('A', loginA())
  await expect(choiceBar()).toBeVisible()
  await openDialog()
  await row('userB').getByRole('button', { name: '입력' }).click()
  await expect(dialog()).toHaveCount(0)
  await expect.poll(() => values(loginA())).toEqual(['userB', PASSWORD])
  await expect.poll(visibleViews).toEqual([true])
})

test('채울 수 없는 화면에서는 창에 이유를 보여 준다', async () => {
  await add('A', 'userA')
  await add('A', 'userB')
  const reason = '로그인 화면이 아니어서 계정을 입력하지 않았습니다.'
  await open('A', urlA())
  await openDialog()
  await row('userA').getByRole('button', { name: '입력' }).click()
  await expect(dialog().getByRole('alert')).toHaveText(reason)
  await dialog().getByRole('button', { name: '닫기', exact: true }).click()

  // 주소는 그대로인데 입력칸만 사라진 화면.
  await open('A', loginA())
  await expect(choiceBar()).toBeVisible()
  await inSite(app, loginA(), "document.querySelector('form').remove()")
  await expect(choiceBar()).toHaveCount(0)
  await openDialog()
  await row('userA').getByRole('button', { name: '입력' }).click()
  await expect(dialog().getByRole('alert')).toHaveText(reason)
})

test('수정 창에 저장된 비밀번호가 보이지 않고, 비워 두면 기존 값이 유지된다', async () => {
  await add('A', 'userA', '관리자')
  await open('A', urlA())
  await openDialog()
  await row('userA').getByRole('button', { name: '수정' }).click()
  const form = dialog('계정 수정')
  const password = form.getByLabel('비밀번호', { exact: true })
  await expect(password).toHaveValue('')
  await expect(password).toHaveAttribute('type', 'password')
  await expect(password).toHaveAttribute('placeholder', '바꿀 때만 입력')
  await expect(form.getByLabel('아이디', { exact: true })).toHaveValue('userA')
  expect(await shell.content()).not.toContain(PASSWORD)
  await form.getByLabel('표시 이름').fill('새 이름')
  await form.getByRole('button', { name: '저장' }).click()
  await expect(row('userA')).toContainText('새 이름')
  await dialog().getByRole('button', { name: '닫기', exact: true }).click()

  await open('A', loginA())
  await expect.poll(() => values(loginA())).toEqual(['userA', PASSWORD])

  await openDialog()
  await row('userA').getByRole('button', { name: '수정' }).click()
  await password.fill('changed-pw')
  await form.getByRole('button', { name: '저장' }).click()
  await dialog().getByRole('button', { name: '닫기', exact: true }).click()
  await open('A', loginA())
  await expect.poll(() => values(loginA())).toEqual(['userA', 'changed-pw'])
})

test('listAccounts 응답에 password가 없다', async () => {
  const id = await add('A', 'userA')
  const listed = await shell.evaluate(() => window.hub.listAccounts('A'))
  expect(listed).toEqual({
    ok: true,
    value: [{ id, siteId: 'A', label: 'userA', username: 'userA' }]
  })
  expect(JSON.stringify(listed)).not.toContain(PASSWORD)
  expect(JSON.stringify(await state())).not.toContain(PASSWORD)
})

test('잘못된 요청은 main이 거절한다', async () => {
  await add('A', 'userA')
  const results = await shell.evaluate(async () => {
    const hub = window.hub as unknown as Record<string, (arg: unknown) => Promise<unknown>>
    const calls = ['listAccounts', 'deleteAccount', 'copyUsername', 'copyPassword']
    const rejected = await Promise.all(
      calls.map((name) => hub[name](1).then(() => false, () => true))
    )
    const unknown = await window.hub.copyPassword('none')
    return { rejected, unknown: unknown.ok }
  })
  expect(results).toEqual({ rejected: [true, true, true, true], unknown: false })
  expect((await copied()).text).toBe('')
})

test('같은 아이디는 두 번 저장하지 않는다', async () => {
  await add('A', 'userA')
  await open('A', urlA())
  await openDialog()
  await dialog().getByRole('button', { name: '계정 추가' }).click()
  const form = dialog('계정 추가')
  await fillForm(form, 'userA', 'other')
  await expect(form.getByRole('alert')).toContainText('같은 아이디')
  await form.getByRole('button', { name: '취소' }).click()
  await expect(rows()).toHaveCount(1)
})

test('삭제는 어느 사이트와 환경인지 보여 주고 확인받는다', async () => {
  await add('P', 'userA')
  await add('P', 'userB')
  await open('P', `${urlP()}login`)
  await expect(choiceBar()).toBeVisible()
  await openDialog()
  await row('userB').getByRole('button', { name: '삭제' }).click()
  const target = confirm().getByRole('group', { name: '대상 사이트' })
  await expect(target).toContainText('운영')
  await expect(target).toContainText(urlP())
  await expect(confirm()).toContainText('userB')
  await confirm().getByRole('button', { name: '취소' }).click()
  await expect(rows()).toHaveCount(2)

  await row('userB').getByRole('button', { name: '삭제' }).click()
  await confirm().getByRole('button', { name: '삭제' }).click()
  await expect(rows()).toHaveCount(1)
  await expect(choiceBar()).toHaveCount(0)
})

test('복사한 비밀번호는 기록에 남기지 않게 쓰고, 종료할 때 지운다', async () => {
  await add('A', 'userA')
  await open('A', urlA())
  await openDialog()
  await row('userA').getByRole('button', { name: '아이디 복사' }).click()
  await expect(row('userA').getByRole('button', { name: '✓ 아이디 복사함' })).toBeVisible()
  expect(await copied()).toEqual({ text: 'userA', types: ['text/plain'] })

  await row('userA').getByRole('button', { name: '비밀번호 복사' }).click()
  await expect(dialog().getByRole('status')).toHaveText(
    '비밀번호를 복사했습니다. 30초 뒤 클립보드에서 지웁니다.'
  )
  const held = await copied()
  expect(held.text).toBe(PASSWORD)
  for (const name of HIDDEN_FORMATS) {
    expect(held.types).toContain(`electron application/osclipboard;format="${name}"`)
  }
  expect(await shell.content()).not.toContain(PASSWORD)
  expect(existsSync(clearedMark())).toBe(false)
  await app.close()
  expect(existsSync(clearedMark())).toBe(true)
})

test('보는 탭이나 사이트가 바뀌면 계정 창을 닫는다', async () => {
  await add('A', 'userA')
  await open('P', urlP())
  await open('A', urlA())
  await openDialog()
  await shell.evaluate(() => window.hub.openSite('P'))
  await expect(shell.getByRole('dialog')).toHaveCount(0)
  await expect.poll(visibleViews).toEqual([true, false])

  await open('A', urlA())
  await openDialog()
  await row('userA').getByRole('button', { name: '삭제' }).click()
  await shell.evaluate(() => window.hub.deleteSite('A'))
  await expect(shell.getByRole('dialog')).toHaveCount(0)
  await expect.poll(async () => (await state()).tabs.length).toBe(1)
  await expect.poll(visibleViews).toEqual([true])
})

test('Ctrl+W, R, K는 계정 창을 깨지 않는다', async () => {
  await open('A', urlA())
  await inSite(app, urlA(), 'window.marker = 1')
  await openDialog()
  for (const key of ['W', 'R', 'K']) {
    await pressIn(app, null, key, ['control'])
    await shell.keyboard.press(`Control+${key}`)
  }
  await shell.waitForTimeout(500)
  await expect(dialog()).toBeVisible()
  await expect(shell.getByRole('dialog')).toHaveCount(1)
  expect((await state()).tabs).toHaveLength(1)
  expect(await inSite(app, urlA(), 'window.marker ?? null')).toBe(1)
  await shell.keyboard.press('Escape')
  await expect(dialog()).toHaveCount(0)
  await expect.poll(visibleViews).toEqual([true])
})

test('주소줄로 연 사이트도 계정을 저장해 다시 채우고, 등록하면 그 사이트로 옮긴다', async () => {
  const web = await startFixture(0)
  try {
    const login = `${web.url}/aaa/login`
    const enter = async (): Promise<void> => {
      await shell.evaluate((url) => window.hub.submitAddress(url), login)
      await expect.poll(() => shown(login, "document.querySelector('[name=pw]') !== null")).toBe(true)
    }
    await enter()
    expect(await shown(login, 'typeof siteHub')).toBe('undefined')
    await typeInto(app, login, 'id', 'userW')
    await typeInto(app, login, 'pw', PASSWORD)
    await clickIn(app, login, 'button')
    const bar = shell.getByRole('region', { name: '계정 저장' })
    await expect(bar).toContainText(`userW · ${new URL(web.url).host}`)
    await bar.getByRole('button', { name: '저장' }).click()
    await expect(bar).toHaveCount(0)
    expect(await readFile(join(userData, 'accounts.json'), 'utf8')).not.toContain(PASSWORD)

    // 탭을 닫으면 로그인은 사라지지만 계정은 남는다.
    const { activeTabId } = await state()
    await shell.evaluate((id) => window.hub.closeTab(id!), activeTabId)
    await enter()
    await expect.poll(() => values(login)).toEqual(['userW', PASSWORD])
    await keyButton().click()
    await expect(row('userW')).toBeVisible()
    await expect(dialog().getByRole('group', { name: '대상 사이트' })).toContainText(web.url)
    await dialog().getByRole('button', { name: '닫기' }).last().click()

    const flags = { favorite: false, notify: false, autoOpen: false }
    const input = { name: '새 사이트', url: `${web.url}/`, scope: '/', project: null, env: 'common', color: 'navy', ...flags } as const
    const created = await shell.evaluate((value) => window.hub.createSite(value), input)
    if (!created.ok) throw new Error(created.reason)
    const listed = await shell.evaluate((id) => window.hub.listAccounts(id), created.value.id)
    expect(listed).toMatchObject({ ok: true, value: [{ username: 'userW' }] })
  } finally {
    await web.close()
  }
})
