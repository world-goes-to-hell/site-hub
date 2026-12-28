import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp, tryInSite } from './helpers'

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const siteUrl = (): string => `${fixture.url}/aaa/`

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = { id: 'a', name: 'alpha', url: siteUrl(), scope: '', project: null }
  const saved = { ...site, env: 'common', color: 'navy', order: 0, ...flags }
  await writeFile(join(userData, 'sites.json'), JSON.stringify([saved]))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
  // 저장 창은 시험에서 누를 수 없으므로 저장할 곳을 정해 준다.
  await app.evaluate(({ app }, dir) => {
    app.on('session-created', (session) => {
      session.on('will-download', (_event, item) => item.setSavePath(`${dir}/${item.getFilename()}`))
    })
  }, userData)
  await shell.locator('.sidebar .site-open', { hasText: 'alpha' }).click()
  await expect.poll(() => tryInSite(app, siteUrl(), 'document.readyState')).toBe('complete')
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const download = (name: string): Promise<unknown> =>
  inSite(app, siteUrl(), `location.href = 'download-${name}'; true`)

test('받은 파일을 목록에 보이고, 실행 파일은 여기에서 열지 않는다', async () => {
  await download('note.txt')
  await expect.poll(() => readFile(join(userData, 'note.txt'), 'utf8').catch(() => '')).toBe('hello')
  await download('tool.exe')
  await expect.poll(() => readFile(join(userData, 'tool.exe'), 'utf8').catch(() => '')).toBe('hello')

  await shell.getByRole('button', { name: '내려받기', exact: true }).click()
  const list = shell.getByRole('dialog', { name: '내려받기' })
  const row = (name: string): ReturnType<Page['locator']> =>
    list.getByRole('listitem').filter({ hasText: name })
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await expect(row('note.txt').getByRole('button', { name: '열기' })).toBeVisible()
  await expect(row('tool.exe').getByRole('button', { name: '폴더에서 보기' })).toBeVisible()
  await expect(row('tool.exe').getByRole('button', { name: '열기' })).toHaveCount(0)

  await list.getByRole('button', { name: '끝난 항목 지우기' }).click()
  await expect(list.getByRole('listitem')).toHaveCount(0)
  await expect(list.getByText('받은 파일이 없습니다.')).toBeVisible()
})
