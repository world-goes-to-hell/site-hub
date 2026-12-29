import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { clickIn, inSite, launchApp, pressIn, typeInto } from './helpers'

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

/** 내 계정의 탭은 로그인하면 base에 있고, 새로 연 탭은 login에서 시작하므로 주소로 구분된다. */
const base = (): string => `${fixture.url}/aaa/`
const login = (): string => `${base()}login`

const VALUES = "['id', 'pw'].map((name) => document.querySelector(`[name=${name}]`)?.value ?? null)"
const shown = (url: string, js: string): Promise<unknown> => inSite(app, url, js).catch(() => null)
const who = (url: string): Promise<unknown> =>
  shown(url, "document.getElementById('who')?.textContent ?? null")
const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())

async function signIn(user: string): Promise<void> {
  await expect.poll(() => shown(login(), "document.querySelector('[name=pw]') !== null")).toBe(true)
  await typeInto(app, login(), 'id', user)
  await typeInto(app, login(), 'pw', `pw-${user}`)
  await clickIn(app, login(), 'button')
}

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = { id: 'a', name: 'ERP', url: login(), scope: '/aaa', project: null, env: 'dev' }
  const other = { ...site, id: 'b', name: 'MAIL', url: `${fixture.url}/bbb/`, scope: '/bbb' }
  await writeFile(
    join(userData, 'sites.json'),
    JSON.stringify([
      { ...site, color: 'navy', order: 0, ...flags },
      { ...other, color: 'navy', order: 1, ...flags }
    ])
  )
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정', exact: true })).toBeVisible()
  for (const user of ['kim', 'lee']) {
    await shell.evaluate(
      (name) =>
        window.hub.saveAccount({
          siteId: 'a',
          label: name,
          username: name,
          password: `pw-${name}`
        }),
      user
    )
  }
  await shell.evaluate(() => window.hub.openSite('a'))
  await signIn('kim')
  await expect.poll(() => who(base())).toBe('kim')
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('다른 계정의 탭은 로그인 공간이 따로이고, 고른 계정만 채운다', async () => {
  const list = shell.getByRole('navigation', { name: '사이트 목록' })
  await list.getByRole('button', { name: 'ERP', exact: true }).click({ button: 'right' })
  await shell.getByRole('menuitem', { name: '다른 계정으로 열기' }).click()
  await shell.getByRole('menuitem', { name: 'lee' }).click()

  // 내 로그인(kim)이 보이지 않는 새 로그인 화면이고, lee만 채운다.
  await expect.poll(() => shown(login(), VALUES)).toEqual(['lee', 'pw-lee'])
  await expect(shell.getByRole('region', { name: '계정 고르기' })).toHaveCount(0)
  const tabs = shell.getByRole('navigation', { name: '열린 탭' })
  await expect(tabs).toContainText('lee')

  await clickIn(app, login(), 'button')
  await expect.poll(async () => (await state()).tabs.map((tab) => tab.url)).toEqual([base(), base()])
  const mine = await app.evaluate(async ({ webContents }, url) => {
    const found = webContents.getAllWebContents().filter((each) => each.getURL() === url)
    return Promise.all(
      found.map((each) =>
        each.executeJavaScript("document.getElementById('who').textContent") as Promise<string>
      )
    )
  }, base())
  expect([...mine].sort()).toEqual(['kim', 'lee'])
})

test('새로 로그인 탭은 채우지 않고, 홈 버튼은 그 탭에서 연다', async () => {
  await shell.evaluate(() => window.hub.openAccountTab('a', null))
  await expect.poll(() => shown(login(), VALUES)).toEqual(['', ''])
  await shell.waitForTimeout(600)
  expect(await shown(login(), VALUES)).toEqual(['', ''])
  await signIn('park')
  await expect.poll(async () => (await state()).tabs.map((tab) => tab.url)).toEqual([base(), base()])

  await shell.getByRole('button', { name: '이 사이트의 첫 화면으로 이동' }).click()
  await expect.poll(async () => (await state()).tabs.map((tab) => tab.url)).toEqual([base(), login()])
  expect((await state()).tabs).toHaveLength(2)
})

test('계정 탭에서 새 탭으로 연 다른 등록 사이트는 그 계정의 탭으로 열린다', async () => {
  await shell.evaluate(() => window.hub.openAccountTab('a', null))
  await signIn('park')
  await expect.poll(async () => (await state()).tabs.map((tab) => tab.url)).toEqual([base(), base()])
  // 방금 로그인한 계정 탭만 골라 새 탭을 연다.
  await app.evaluate(async ({ webContents }) => {
    for (const contents of webContents.getAllWebContents()) {
      await contents
        .executeJavaScript(
          "document.getElementById('who')?.textContent === 'park' && void window.open('/bbb/', '_blank')"
        )
        .catch(() => undefined)
    }
  })
  await expect.poll(() => who(`${fixture.url}/bbb/`)).toBe('park')
  const opened = (await state()).tabs.map((tab) => [tab.siteId, tab.account !== undefined])
  expect(opened).toEqual([['a', false], ['a', true], ['a', true]])
})

test('계정을 지우면 그 계정으로 연 탭을 닫는다', async () => {
  const id = await shell.evaluate(async () => {
    const listed = await window.hub.listAccounts('a')
    return listed.ok ? listed.value.find(({ label }) => label === 'lee')?.id : undefined
  })
  await shell.evaluate((accountId) => window.hub.openAccountTab('a', accountId), id!)
  await expect.poll(async () => (await state()).tabs.length).toBe(2)
  // 내 탭을 먼저 닫아 두면, 다시 열기가 계정 탭을 살리는지 보인다.
  await shell.evaluate(async () => {
    const mine = (await window.hub.getState()).tabs.find((tab) => tab.account === undefined)!
    await window.hub.closeTab(mine.id)
  })
  await shell.evaluate((accountId) => window.hub.deleteAccount(accountId), id!)
  await expect.poll(async () => (await state()).tabs.length).toBe(0)
  await pressIn(app, null, 'T', ['control', 'shift'])
  await expect.poll(async () => (await state()).tabs.map((tab) => tab.url)).toEqual([base()])
})

test('공통 업무 사이트의 계정 탭을 닫으면 옆의 계정 탭으로 간다', async () => {
  await shell.evaluate(() => window.hub.openAccountTab('a', null))
  const first = (await state()).activeTabId
  await shell.evaluate(() => window.hub.openAccountTab('a', null))
  const second = (await state()).activeTabId!
  await shell.evaluate((id) => window.hub.closeTab(id), second)
  await expect.poll(async () => (await state()).activeTabId).toBe(first)
})
