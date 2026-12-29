import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { startFixture, type Fixture } from './fixtures/server'
import { launchApp, pressIn } from './helpers'

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const url = (path: string): string => `${fixture.url}/${path}`

/** 보고 있는 탭의 주소. */
const shown = (): Promise<string | null> =>
  shell.evaluate(async () => {
    const { tabs, activeTabId } = await window.hub.getState()
    return tabs.find(({ id }) => id === activeTabId)?.url ?? null
  })

async function start(): Promise<void> {
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정' })).toBeVisible()
}

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false, color: 'navy' }
  const place = { url: url('erp/'), scope: '/erp', project: 'ATLAS', env: 'dev', order: 0 }
  const sites = [{ id: 'erp', name: 'ERP', ...place, ...flags }]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  await start()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('보던 화면을 저장하고, 검색과 홈에서 다시 열고, 지운다', async () => {
  const target = url('erp/board/list?page=3')
  await shell.evaluate((to) => window.hub.openSite('erp', to), target)
  await expect.poll(shown).toEqual(target)

  await shell.getByRole('button', { name: '이 화면을 바로 가기로 저장' }).click()
  const dialog = shell.getByRole('dialog')
  await dialog.getByLabel('이름').fill('게시판 목록')
  await dialog.getByRole('button', { name: '저장' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(shell.getByRole('button', { name: '화면 바로 가기 수정' })).toBeVisible()

  // 앱을 다시 켜도 남고, 홈의 목록에서 연다.
  await app.close()
  await start()
  await shell.getByRole('button', { name: '홈', exact: true }).click()
  const list = shell.getByRole('region', { name: '화면 바로 가기' })
  await list.getByRole('button', { name: /게시판 목록/ }).click()
  await expect.poll(shown).toEqual(target)

  // 검색 창에서는 이름으로 찾는다.
  await shell.evaluate((to) => window.hub.openSite('erp', to), url('erp/other'))
  await expect.poll(shown).toEqual(url('erp/other'))
  await pressIn(app, null, 'K', ['control'])
  await shell.getByRole('combobox').fill('게시판')
  await shell.getByRole('option', { name: /게시판 목록/ }).click()
  await expect.poll(shown).toEqual(target)

  await shell.getByRole('button', { name: '홈', exact: true }).click()
  await list.getByRole('button', { name: /게시판 목록/ }).click({ button: 'right' })
  await shell.getByRole('menuitem', { name: '바로 가기 삭제' }).click()
  await expect(list).toHaveCount(0)
})
