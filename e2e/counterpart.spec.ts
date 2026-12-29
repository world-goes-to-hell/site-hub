import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { startFixture, type Fixture } from './fixtures/server'
import { launchApp } from './helpers'

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const url = (path: string): string => `${fixture.url}/${path}`

function site(id: string, env: string, order: number): object {
  const flags = { favorite: false, notify: false, autoOpen: false }
  const place = { url: url(`${id}/`), scope: `/${id}`, project: 'ATLAS', env, color: 'navy', order }
  return { id, name: '홈페이지', ...place, ...flags }
}

/** 보고 있는 탭의 사이트와 주소. */
const shown = (): Promise<readonly [string | null, string] | null> =>
  shell.evaluate(async () => {
    const { tabs, activeTabId } = await window.hub.getState()
    const tab = tabs.find(({ id }) => id === activeTabId)
    return tab ? ([tab.siteId, tab.url] as const) : null
  })

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const sites = [site('dev', 'dev', 0), site('prod', 'prod', 1)]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정' })).toBeVisible()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('운영에서 보던 화면을 개발에서 열고, 운영에서 열 때는 주소를 보여 주고 묻는다', async () => {
  await shell.evaluate((to) => window.hub.openSite('prod', to), url('prod/board/list?page=3'))
  await expect.poll(shown).toEqual(['prod', url('prod/board/list?page=3')])

  await shell.getByRole('button', { name: '개발 화면으로 전환' }).click()
  await expect.poll(shown).toEqual(['dev', url('dev/board/list?page=3')])

  await shell.evaluate((to) => window.hub.openSite('dev', to), url('dev/board/view?no=9'))
  await expect.poll(shown).toEqual(['dev', url('dev/board/view?no=9')])
  const toProd = shell.getByRole('button', { name: '운영에서 열기' })
  await toProd.click()
  const dialog = shell.getByRole('dialog')
  await expect(dialog).toContainText(url('prod/board/view?no=9'))
  await dialog.getByRole('button', { name: '취소' }).click()
  await expect(dialog).toHaveCount(0)
  expect(await shown()).toEqual(['dev', url('dev/board/view?no=9')])

  await toProd.click()
  await dialog.getByRole('button', { name: '운영에서 열기' }).click()
  await expect.poll(shown).toEqual(['prod', url('prod/board/view?no=9')])
  // 운영 화면에는 주소줄의 버튼이 없다. 경고 띠의 버튼을 쓴다.
  await expect(toProd).toHaveCount(0)
})
