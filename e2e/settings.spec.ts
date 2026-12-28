import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { link, writeBookmarks } from './fixtures/chrome-bookmarks'
import { version } from '../package.json'
import { startFixture, type Fixture } from './fixtures/server'
import { launchApp } from './helpers'

let fixture: Fixture
let userData: string
let localAppData: string
let app: ElectronApplication
let shell: Page

async function start(): Promise<void> {
  app = await launchApp(userData, [], { LOCALAPPDATA: localAppData })
  shell = await app.firstWindow()
  expect(await app.evaluate(({ app }) => app.getPath('userData'))).toBe(userData)
  expect(await app.evaluate(() => process.env['LOCALAPPDATA'])).toBe(localAppData)
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
}

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  localAppData = await mkdtemp(join(tmpdir(), 'hub-e2e-local-'))
  await writeBookmarks(localAppData, link('위키', 'https://wiki.example.invalid/'))
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  const options = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }
  await Promise.all([rm(userData, options), rm(localAppData, options)])
})

const sidebar = (): Locator => shell.getByRole('complementary')
const dialog = (name: string): Locator => shell.getByRole('dialog', { name })

const viewsShown = (): Promise<boolean[]> =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].contentView.children.map((view) => view.getVisible())
  )

async function openSettings(): Promise<Locator> {
  await sidebar().getByRole('button', { name: '설정', exact: true }).click()
  const opened = dialog('설정')
  await expect(opened).toBeVisible()
  return opened
}

test('설정 창은 버전을 보여 주고, 업데이트 서버가 없으면 그렇게 알린다', async () => {
  await start()
  const settings = await openSettings()
  await expect(settings).toContainText('Site.Hub 버전')
  await expect(settings).toContainText(version)
  await expect(settings.getByRole('status')).toHaveText('업데이트 서버가 설정되어 있지 않습니다.')
  await expect(settings.getByRole('button', { name: '업데이트 확인' })).toBeDisabled()
  await settings.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(settings).toHaveCount(0)
})

test('사이트 목록을 파일로 내보내고, 다시 가져오면 있는 것은 건너뛴다', async () => {
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = { id: 'a', name: '메일', url: 'https://mail.example.invalid/', scope: '' }
  const saved1 = { ...site, project: null, env: 'common', color: 'navy', order: 0, ...flags }
  await writeFile(join(userData, 'sites.json'), JSON.stringify([saved1]))
  await start()
  const path = join(userData, 'exported.json')
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
  }, path)
  const settings = await openSettings()

  await settings.getByRole('button', { name: '내보내기' }).click()
  await expect(settings.getByRole('status').last()).toHaveText('1개를 저장했습니다.')
  const saved = await readFile(path, 'utf8')
  expect(saved).toContain('"app": "Site.Hub"')
  expect(saved).not.toContain('password')

  await settings.getByRole('button', { name: '가져오기', exact: true }).click()
  await expect(settings.getByRole('status').last()).toHaveText('0개를 가져왔고 1개는 건너뛰었습니다.')

  const extra = JSON.parse(saved)
  extra.sites = [{ ...extra.sites[0], name: '새 사이트', url: 'https://new.example.com/' }]
  await writeFile(path, JSON.stringify(extra))
  await settings.getByRole('button', { name: '가져오기', exact: true }).click()
  await expect(settings.getByRole('status').last()).toHaveText('1개를 가져왔습니다.')
  await settings.getByRole('button', { name: '닫기' }).last().click()
  await expect(sidebar().getByRole('button', { name: '새 사이트', exact: true })).toBeVisible()
})

test('개발 실행에서는 PC를 켤 때 실행을 켤 수 없다', async () => {
  await start()
  const settings = await openSettings()
  const box = settings.getByRole('checkbox', { name: 'PC를 켤 때 Site.Hub 실행' })
  await expect(box).toBeDisabled()
  await expect(box).not.toBeChecked()
  await expect(settings.getByText('설치한 앱에서만 켤 수 있습니다.')).toBeVisible()
})

test('설정에서 북마크 가져오기 창을 연다', async () => {
  await start()
  const settings = await openSettings()
  await settings.getByRole('button', { name: 'Chrome 북마크 가져오기' }).click()
  await expect(dialog('Chrome 북마크 가져오기').getByRole('checkbox')).toHaveCount(1)
  await expect(dialog('설정')).toHaveCount(0)
})

test('사이트를 보다가 열면 사이트 화면을 잠시 숨기고, 접은 목록에서도 연다', async () => {
  const flags = { favorite: true, notify: false, autoOpen: false }
  const site = { id: 'a', name: '업무', url: `${fixture.url}/aaa/`, scope: '', project: null }
  const saved = { ...site, env: 'common', color: 'navy', order: 0, ...flags }
  await writeFile(join(userData, 'sites.json'), JSON.stringify([saved]))
  await start()
  await sidebar().getByRole('button', { name: '업무', exact: false }).first().click()
  await expect.poll(viewsShown).toEqual([true])

  await sidebar().getByRole('button', { name: '목록 접기' }).click()
  const settings = await openSettings()
  await expect.poll(viewsShown).toEqual([false])
  await shell.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await expect.poll(viewsShown).toEqual([true])
})
