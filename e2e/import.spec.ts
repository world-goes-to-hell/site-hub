import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { folder, link, writeBookmarks } from './fixtures/chrome-bookmarks'
import { launchApp } from './helpers'

let userData: string
let localAppData: string
let app: ElectronApplication
let shell: Page

/** 실제 Chrome 프로필을 읽지 않는 것을 확인한 뒤에만 시험을 이어 간다. */
async function start(): Promise<void> {
  app = await launchApp(userData, [], { LOCALAPPDATA: localAppData })
  shell = await app.firstWindow()
  expect(await app.evaluate(() => process.env['LOCALAPPDATA'])).toBe(localAppData)
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
}

test.beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  localAppData = await mkdtemp(join(tmpdir(), 'hub-e2e-local-'))
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  const options = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }
  await Promise.all([rm(userData, options), rm(localAppData, options)])
})

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const dialog = (name: string): Locator => shell.getByRole('dialog', { name })

async function openImport(): Promise<Locator> {
  await shell.getByRole('complementary').getByRole('button', { name: '사이트 추가' }).click()
  await dialog('사이트 추가').getByRole('button', { name: 'Chrome 북마크에서 가져오기' }).click()
  const opened = dialog('Chrome 북마크 가져오기')
  await expect(opened).toBeVisible()
  await expect(dialog('사이트 추가')).toHaveCount(0)
  return opened
}

const seed = (): Promise<void> =>
  writeBookmarks(
    localAppData,
    folder('업무', link('관리자 화면', 'https://example.invalid/admin/main')),
    link('웹메일', 'https://mail.example.invalid/'),
    link('설정', 'chrome://settings'),
    link('위키', 'https://wiki.example.invalid/')
  )

test('고른 항목만 고른 그룹과 환경으로 등록된다', async () => {
  await seed()
  await start()
  const form = await openImport()
  await expect(form).toContainText('Chrome에 저장된 비밀번호는 읽지 않습니다.')
  await expect(form.getByRole('checkbox')).toHaveCount(3)
  await expect(form.getByRole('checkbox', { checked: true })).toHaveCount(0)
  await expect(form.getByRole('button', { name: '가져오기', exact: true })).toBeDisabled()
  await expect(form.getByText('북마크바 / 업무')).toBeVisible()

  await form.getByRole('checkbox', { name: /관리자 화면/ }).check()
  await form.getByRole('searchbox', { name: '북마크 검색' }).fill('mail')
  await expect(form.getByRole('checkbox')).toHaveCount(1)
  await shell.keyboard.press('Enter')
  expect((await state()).sites).toEqual([])
  await form.getByRole('checkbox', { name: /웹메일/ }).check()
  await expect(form.getByText('2개 선택')).toBeVisible()

  await form.getByLabel('그룹', { exact: true }).selectOption({ label: '새 그룹 만들기' })
  await form.getByLabel('새 그룹 이름').fill('ATLAS')
  await form.getByText('개발', { exact: true }).click()
  await form.getByRole('button', { name: '가져오기', exact: true }).click()
  await expect(form).toBeHidden()

  const place = { project: 'ATLAS', env: 'dev' }
  expect((await state()).sites).toMatchObject([
    { name: '관리자 화면', scope: '/admin', ...place },
    { name: '웹메일', url: 'https://mail.example.invalid/', scope: '/', ...place }
  ])
  expect((await state()).sites).toHaveLength(2)
})

test('등록한 주소는 환경과 함께 표시하고 고를 수 없다', async () => {
  await seed()
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = { id: 'm', name: '메일', url: 'https://mail.example.invalid', scope: '/' }
  const saved = { ...site, project: null, env: 'prod', color: 'navy', order: 0, ...flags }
  await writeFile(join(userData, 'sites.json'), JSON.stringify([saved]))
  await start()
  const form = await openImport()
  const registered = form.getByRole('checkbox', { name: /웹메일/ })
  await expect(registered).toBeDisabled()
  const row = form.getByRole('listitem').filter({ hasText: '웹메일' })
  await expect(row.getByText('이미 등록됨')).toBeVisible()
  await expect(row.getByText('운영', { exact: true })).toBeVisible()
  await shell.keyboard.press('Escape')
  await expect(form).toBeHidden()
  expect((await state()).sites).toHaveLength(1)
})

test('그 사이에 지운 북마크는 등록하지 않고 이유를 보여 준다', async () => {
  await seed()
  await start()
  const form = await openImport()
  await form.getByRole('checkbox', { name: /웹메일/ }).check()
  await form.getByRole('checkbox', { name: /위키/ }).check()
  await writeBookmarks(localAppData, link('위키', 'https://wiki.example.invalid/'))
  await form.getByRole('button', { name: '가져오기', exact: true }).click()

  await expect(form.getByRole('alert')).toContainText('1개를 등록했고 1개는 등록하지 못했습니다.')
  await expect(form.getByRole('alert')).toContainText('Chrome 북마크에서 찾을 수 없습니다.')
  await expect(form.getByRole('checkbox', { name: /위키/ })).toBeDisabled()
  // 사라진 항목이 선택에 남으면 풀 수 없고, 가져올 때마다 같은 실패가 되풀이된다.
  await expect(form.getByText('0개 선택')).toBeVisible()
  await expect(form.getByRole('button', { name: '가져오기', exact: true })).toBeDisabled()
  expect((await state()).sites.map((item) => item.name)).toEqual(['위키'])
})

test('북마크가 없으면 없다고 알리고, 긴 목록도 1100x700 창 안에 든다', async () => {
  await start()
  const empty = await openImport()
  await expect(empty.getByText('가져올 Chrome 북마크가 없습니다.')).toBeVisible()
  await shell.keyboard.press('Escape')

  const many = Array.from({ length: 200 }, (_, index) =>
    link(`긴 이름의 북마크 ${index} `.repeat(4), `https://a.example.invalid/${'p'.repeat(150)}/${index}`)
  )
  await writeBookmarks(localAppData, ...many)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 700))
  const form = await openImport()
  await expect(form.getByRole('checkbox')).toHaveCount(200)
  const submit = form.getByRole('button', { name: '가져오기', exact: true })
  await expect(submit).toBeInViewport({ ratio: 1 })
  await expect(form.getByRole('searchbox')).toBeInViewport({ ratio: 1 })
  const wide = await form.evaluate((element) =>
    [...element.querySelectorAll('.dialog-body, .import-list')].some(
      (box) => box.scrollWidth > box.clientWidth + 1
    )
  )
  expect(wide).toBe(false)
})
