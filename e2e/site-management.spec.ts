import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { launchApp } from './helpers'

let first: Fixture
let second: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

async function start(): Promise<void> {
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
}

test.beforeEach(async () => {
  first = await startFixture(0)
  second = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await Promise.all([first.close(), second.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const home = (): Locator => shell.getByRole('main')
const sidebar = (): Locator => shell.getByRole('complementary')
const dialog = (name: string): Locator => shell.getByRole('dialog', { name })

function savedSite(id: string, overrides: object = {}): object {
  const flags = { favorite: false, notify: false, autoOpen: false }
  const place = { url: `${first.url}/aaa/`, scope: '', project: null, env: 'common', order: 0 }
  return { id, name: id, color: 'navy', ...flags, ...place, ...overrides }
}

const saveSites = (...sites: object[]): Promise<void> =>
  writeFile(join(userData, 'sites.json'), JSON.stringify(sites))

const accountsFile = (): string => join(userData, 'accounts.json')

const saveAccount = (siteId: string): Promise<void> =>
  writeFile(
    accountsFile(),
    JSON.stringify([{ id: 'acc', siteId, label: 'u', username: 'u', secret: 'c2VjcmV0' }])
  )

const accountCount = async (): Promise<number> =>
  (JSON.parse(await readFile(accountsFile(), 'utf8')) as unknown[]).length

/** 홈에 있는 사이트의 관리 메뉴에서 고른다. */
async function choose(site: string, item: string): Promise<void> {
  await home().getByRole('button', { name: `${site} 관리` }).click()
  await shell.getByRole('menuitem', { name: item }).click()
}

const visibleViews = (): Promise<boolean[]> =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].contentView.children.map((view) => view.getVisible())
  )

test('추가한 사이트가 홈의 프로젝트 카드와 목록에 보인다', async () => {
  await start()
  await sidebar().getByRole('button', { name: '사이트 추가' }).click()
  const form = dialog('사이트 추가')
  await form.getByLabel('이름', { exact: true }).fill('홈페이지')
  await form.getByLabel('주소', { exact: true }).fill(`${first.url}/aaa/main`)
  await expect(form.getByLabel('구분 경로')).toHaveValue('/aaa')
  await form.getByLabel('그룹', { exact: true }).selectOption({ label: '새 그룹 만들기' })
  await form.getByLabel('새 그룹 이름').fill('ATLAS')
  await form.getByText('개발', { exact: true }).click()
  await form.getByRole('button', { name: '저장' }).click()
  await expect(form).toBeHidden()

  const card = home().getByRole('region', { name: 'ATLAS' })
  await expect(card.getByText('개발', { exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: '홈페이지', exact: true })).toBeVisible()
  const entry = sidebar().getByRole('button', { name: '홈페이지', exact: true })
  await expect(entry).toBeVisible()
  // 환경은 묶음으로 보여 준다.
  const group = sidebar().getByRole('group', { name: '개발', exact: true })
  await expect(group.getByRole('button', { name: '홈페이지', exact: true })).toBeVisible()
  await expect(group.locator('.env-title')).toHaveText('개발')
  expect((await state()).sites[0]).toMatchObject({ scope: '/aaa', project: 'ATLAS', env: 'dev' })
})

test('왼쪽 목록은 공통 업무가 프로젝트보다 위다', async () => {
  await saveSites(savedSite('메일'), savedSite('관리', { project: 'ATLAS', env: 'dev' }))
  await start()
  await expect(sidebar().getByRole('heading')).toHaveText(['공통 업무', '프로젝트'])
})

test('공통 업무는 옆으로 나란히, 프로젝트의 사이트는 아래로 놓는다', async () => {
  const project = { project: 'ATLAS', env: 'dev' }
  await saveSites(
    savedSite('메일'),
    savedSite('이름이 두 줄인 채팅', { order: 1 }),
    savedSite('관리', { ...project, order: 2 }),
    savedSite('포털', { ...project, order: 3 })
  )
  await start()
  const box = async (name: string): Promise<{ x: number; y: number }> =>
    (await sidebar().getByRole('button', { name, exact: true }).boundingBox())!
  const [mail, chat, admin, portal] = await Promise.all(['메일', '이름이 두 줄인 채팅', '관리', '포털'].map(box))
  expect(chat.y).toBe(mail.y)
  expect(chat.x).toBeGreaterThan(mail.x)
  const icons = await sidebar()
    .locator('.tile .site-icon')
    .evaluateAll((all) => all.map((icon) => icon.getBoundingClientRect().top))
  expect(new Set(icons).size).toBe(1)
  expect(portal.x).toBe(admin.x)
  expect(portal.y).toBeGreaterThan(admin.y)
})

test('직접 고친 구분 경로는 주소를 바꿔도 남는다', async () => {
  await start()
  await sidebar().getByRole('button', { name: '사이트 추가' }).click()
  const form = dialog('사이트 추가')
  await form.getByLabel('주소', { exact: true }).fill(`${first.url}/aaa/main`)
  await form.getByLabel('구분 경로').fill('/')
  await form.getByLabel('주소', { exact: true }).fill(`${first.url}/bbb/main`)
  await expect(form.getByLabel('구분 경로')).toHaveValue('/')
})

test('잘못된 주소는 저장되지 않고 이유가 보인다', async () => {
  await start()
  await sidebar().getByRole('button', { name: '사이트 추가' }).click()
  const form = dialog('사이트 추가')
  await form.getByLabel('이름', { exact: true }).fill('메일')
  await form.getByLabel('주소', { exact: true }).fill('ftp://example.com')
  await form.getByRole('button', { name: '저장' }).click()
  await expect(form.getByRole('alert')).toContainText('http:// 또는 https://')
  expect((await state()).sites).toEqual([])
})

test('계정이 있는 사이트의 origin을 바꾸면 확인 창이 뜨고, 기본 선택은 계정 삭제다', async () => {
  await saveSites(savedSite('메일'))
  await saveAccount('메일')
  await start()
  await choose('메일', '수정')
  const form = dialog('사이트 수정')
  await form.getByLabel('주소', { exact: true }).fill(`${second.url}/aaa/`)
  await form.getByRole('button', { name: '저장' }).click()
  const confirm = dialog('저장한 계정을 지울까요?')
  await expect(confirm.getByRole('radio', { name: /계정 지우기/ })).toBeChecked()
  expect((await state()).sites[0].url).toBe(`${first.url}/aaa/`)
  expect(await accountCount()).toBe(1)

  await confirm.getByRole('button', { name: '저장' }).click()
  await expect(confirm).toBeHidden()
  await expect(form).toBeHidden()
  expect((await state()).sites[0].url).toBe(`${second.url}/aaa/`)
  expect(await accountCount()).toBe(0)
})

test('origin을 바꿀 때 계정 유지를 고르면 남고, 취소하면 아무것도 바뀌지 않는다', async () => {
  await saveSites(savedSite('메일'))
  await saveAccount('메일')
  await start()
  await choose('메일', '수정')
  const form = dialog('사이트 수정')
  await form.getByLabel('주소', { exact: true }).fill(`${second.url}/aaa/`)
  await form.getByRole('button', { name: '저장' }).click()
  const confirm = dialog('저장한 계정을 지울까요?')
  await confirm.getByRole('button', { name: '취소' }).click()
  await expect(form).toBeVisible()
  expect((await state()).sites[0].url).toBe(`${first.url}/aaa/`)

  await form.getByRole('button', { name: '저장' }).click()
  await confirm.getByRole('radio', { name: /계정 그대로 두기/ }).check()
  await confirm.getByRole('button', { name: '저장' }).click()
  await expect(form).toBeHidden()
  expect((await state()).sites[0].url).toBe(`${second.url}/aaa/`)
  expect(await accountCount()).toBe(1)
})

test('계정이 없거나 origin이 같으면 묻지 않고 저장한다', async () => {
  await saveSites(savedSite('메일'), savedSite('일정', { order: 1 }))
  await saveAccount('메일')
  await start()
  for (const [name, url] of [
    ['메일', `${first.url}/aaa/new`],
    ['일정', `${second.url}/aaa/`]
  ]) {
    await choose(name, '수정')
    const form = dialog('사이트 수정')
    await form.getByLabel('주소', { exact: true }).fill(url)
    await form.getByRole('button', { name: '저장' }).click()
    await expect(form).toBeHidden()
  }
  expect((await state()).sites.map((site) => site.url)).toEqual([
    `${first.url}/aaa/new`,
    `${second.url}/aaa/`
  ])
  expect(await accountCount()).toBe(1)
})

test('삭제는 확인 후에만 된다', async () => {
  await saveSites(savedSite('메일'))
  await start()
  await choose('메일', '삭제')
  const confirm = dialog('메일 사이트를 삭제할까요?')
  await shell.keyboard.press('Escape')
  await expect(confirm).toBeHidden()
  expect((await state()).sites).toHaveLength(1)

  await choose('메일', '삭제')
  await expect(confirm.getByRole('button', { name: '취소' })).toBeFocused()
  await confirm.getByRole('button', { name: '삭제' }).click()
  await expect(confirm).toBeHidden()
  expect((await state()).sites).toEqual([])
})

test('목록을 접으면 아이콘만 남고, 다시 켜도 접힌 상태다', async () => {
  await saveSites(savedSite('메일', { favorite: true }))
  await start()
  await expect(sidebar().getByText('즐겨찾기')).toBeVisible()
  await sidebar().getByRole('button', { name: '목록 접기' }).click()
  const checkCollapsed = async (): Promise<void> => {
    await expect(sidebar().getByText('즐겨찾기')).toHaveCount(0)
    await expect(sidebar().getByRole('button', { name: '메일', exact: true })).toBeVisible()
    expect((await sidebar().boundingBox())?.width).toBeLessThan(80)
  }
  await checkCollapsed()
  await app.close()
  await start()
  await checkCollapsed()
  await sidebar().getByRole('button', { name: '목록 펼치기' }).click()
  await expect(sidebar().getByText('즐겨찾기')).toBeVisible()
})

test('순서와 즐겨찾기를 메뉴에서 바꾸고, 바꿀 수 없는 방향은 막는다', async () => {
  await saveSites(savedSite('메일'), savedSite('일정', { order: 1 }))
  await start()
  await choose('일정', '앞으로 이동')
  await expect.poll(async () => (await state()).sites.map((site) => site.id)).toEqual(['일정', '메일'])
  await home().getByRole('button', { name: '일정 관리' }).click()
  await expect(shell.getByRole('menuitem', { name: '앞으로 이동' })).toBeDisabled()
  await shell.getByRole('menuitem', { name: '즐겨찾기에 추가' }).click()
  await expect.poll(async () => (await state()).sites[0].favorite).toBe(true)
})

test('메뉴는 키보드로 열고 고르고 닫을 수 있다', async () => {
  await saveSites(savedSite('메일'))
  await start()
  const trigger = home().getByRole('button', { name: '메일 관리' })
  await trigger.focus()
  await shell.keyboard.press('Enter')
  await expect(shell.getByRole('menuitem', { name: '수정' })).toBeFocused()
  await shell.keyboard.press('Escape')
  await expect(shell.getByRole('menu')).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await shell.keyboard.press('Enter')
  await shell.keyboard.press('End')
  await expect(shell.getByRole('menuitem', { name: '삭제' })).toBeFocused()
})

test('사이트 화면은 콘텐츠 영역에 놓이고, 메뉴와 창이 열린 동안 숨는다', async () => {
  await saveSites(savedSite('메일', { project: 'ATLAS', env: 'prod' }))
  await start()
  await home().getByRole('button', { name: '메일', exact: true }).click()
  await expect.poll(visibleViews).toEqual([true])
  await expect(shell.getByRole('navigation', { name: '열린 탭' }).getByText('운영')).toBeVisible()
  await expect(shell.getByLabel('현재 주소')).toHaveValue(`${first.url}/aaa/`)
  const matches = async (): Promise<void> => {
    // 띠나 목록이 바뀌면 미끄러지는 중이므로, 둘을 함께 다시 잰다.
    const both = async (): Promise<boolean> => {
      const region = await home().boundingBox()
      const bounds = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].contentView.children[0].getBounds()
      )
      return JSON.stringify(bounds) === JSON.stringify(region)
    }
    await expect.poll(both).toBe(true)
  }
  await matches()
  await sidebar().getByRole('button', { name: '목록 접기' }).click()
  await matches()

  await sidebar().getByRole('button', { name: '사이트 추가' }).click()
  await expect.poll(visibleViews).toEqual([false])
  await shell.reload()
  await expect.poll(visibleViews).toEqual([true])
  await shell.getByRole('button', { name: 'ATLAS 메일 탭 닫기' }).click()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
})

test('알림은 줄마다 보이고 닫을 수 있다', async () => {
  await writeFile(join(userData, 'sites.json'), '{broken')
  await writeFile(accountsFile(), '{broken')
  await start()
  const notice = shell.getByRole('status')
  await expect(notice.getByText('sites.json.bak')).toBeVisible()
  await expect(notice.getByText('accounts.json.bak')).toBeVisible()
  await expect(notice.locator('p')).toHaveCount(2)
  await notice.getByRole('button', { name: '알림 닫기' }).click()
  await expect(notice).toHaveCount(0)
  expect((await state()).notice).toBeNull()
})

test('1100x700 창에서 넘치거나 잘리는 것이 없다', async () => {
  const long = '이름이 아주 긴 프로젝트의 관리자 화면 사이트입니다 정말로 깁니다'
  await saveSites(
    ...['가', '나', '다', '라', '마', long].map((name, order) => savedSite(name, { order })),
    savedSite('개발', { project: long, env: 'dev', order: 6, favorite: true })
  )
  await start()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 700))
  await expect.poll(() => shell.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(1100)
  const overflow = (): Promise<boolean> =>
    shell.evaluate(() => {
      const wide = [...document.querySelectorAll('html, main, aside, main *, dialog')].filter(
        (element) =>
          element.scrollWidth > element.clientWidth + 1 &&
          getComputedStyle(element).display !== 'inline' &&
          getComputedStyle(element).textOverflow !== 'ellipsis'
      )
      return wide.length > 0
    })
  expect(await overflow()).toBe(false)
  await sidebar().getByRole('button', { name: '사이트 추가' }).click()
  const form = dialog('사이트 추가')
  await expect(form.getByRole('button', { name: '저장' })).toBeInViewport({ ratio: 1 })
  await expect(form.getByRole('heading', { name: '사이트 추가' })).toBeInViewport({ ratio: 1 })
  expect(await overflow()).toBe(false)
})

test('이름이 같은 개발과 운영 사이트를 메뉴, 수정 창, 삭제 창에서 구분할 수 있다', async () => {
  const urls = { dev: `${first.url}/aaa/`, prod: `${second.url}/aaa/` }
  const place = { name: '홈페이지', project: 'ATLAS' }
  await saveSites(
    savedSite('d', { ...place, env: 'dev', url: urls.dev }),
    savedSite('p', { ...place, env: 'prod', url: urls.prod, order: 1 })
  )
  await start()
  for (const [env, label] of [
    ['dev', '개발'],
    ['prod', '운영']
  ] as const) {
    const fullName = `ATLAS 홈페이지 (${label})`
    await expect(sidebar().getByRole('button', { name: `${fullName} 관리` })).toHaveCount(1)
    await home().getByRole('button', { name: `${fullName} 관리` }).click()
    await expect(shell.getByRole('menu', { name: `${fullName} 관리` })).toBeVisible()
    await shell.getByRole('menuitem', { name: '수정' }).click()
    const target = dialog('사이트 수정').getByRole('group', { name: '대상 사이트' })
    await expect(target.getByText(label, { exact: true })).toBeVisible()
    await expect(target.getByText(urls[env])).toBeVisible()
    await shell.keyboard.press('Escape')

    await choose(fullName, '삭제')
    const confirm = dialog(`${fullName} 사이트를 삭제할까요?`)
    await expect(confirm.getByText(label, { exact: true })).toBeVisible()
    await expect(confirm.getByText(urls[env])).toBeVisible()
    await shell.keyboard.press('Escape')
  }
  await choose('ATLAS 홈페이지 (개발)', '삭제')
  await shell.getByRole('dialog').getByRole('button', { name: '삭제' }).click()
  await expect.poll(async () => (await state()).sites.map((site) => site.id)).toEqual(['p'])
})
