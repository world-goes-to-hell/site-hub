import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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

async function start(): Promise<void> {
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정' })).toBeVisible()
}

/** 왼쪽 목록의 사이트를 열고 화면이 뜰 때까지 기다린다. */
async function openSite(): Promise<void> {
  await shell.locator('.sidebar .site-open', { hasText: 'alpha' }).click()
  await expect.poll(() => tryInSite(app, siteUrl(), 'document.readyState')).toBe('complete')
}

const retitle = (title: string): Promise<unknown> =>
  inSite(app, siteUrl(), `document.title = '${title}'; true`)

const addIcon = (path: string): Promise<unknown> =>
  inSite(
    app,
    siteUrl(),
    `const link = document.createElement('link'); link.rel = 'icon'; link.href = '${path}'
     document.head.append(link); true`
  )

/** 그려진 아이콘 그림의 너비. 그림이 없으면 0이다. */
const iconWidth = (): Promise<number> =>
  shell.evaluate(
    () => document.querySelector<HTMLImageElement>('.sidebar img.favicon')?.naturalWidth ?? 0
  )

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = { id: 'a', name: 'alpha', url: siteUrl(), scope: '', project: null }
  const saved = { ...site, env: 'common', color: 'navy', order: 0, ...flags }
  await writeFile(join(userData, 'sites.json'), JSON.stringify([saved]))
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('공통 업무 사이트의 안 읽은 수를 왼쪽 목록에 표시한다', async () => {
  await start()
  await openSite()
  const badge = (area: string): ReturnType<Page['locator']> => shell.locator(`${area} .unread`)
  await retitle('(120) 받은편지함')
  // 공통 업무 사이트는 탭이 없다.
  await expect(badge('.tabs')).toHaveCount(0)
  await expect(badge('.sidebar')).toHaveText('99+')
  await expect(badge('.sidebar')).toHaveAttribute('aria-label', '안 읽음 120개')
  await retitle('받은편지함')
  await expect(shell.locator('.unread')).toHaveCount(0)
})

test('안 읽은 수를 작업 표시줄의 아이콘에 얹는다', async () => {
  await start()
  await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows()
    const calls: string[] = []
    const original = window.setOverlayIcon.bind(window)
    window.setOverlayIcon = (image, description) => {
      calls.push(`${image ? image.getSize().width : 0} ${description}`)
      original(image, description)
    }
    Object.assign(globalThis, { overlayCalls: calls })
  })
  const calls = (): Promise<string[]> =>
    app.evaluate(() => (globalThis as unknown as { overlayCalls: string[] }).overlayCalls)

  await openSite()
  await retitle('(3) 받은편지함')
  await expect.poll(calls).toEqual(['16 안 읽은 알림 3개'])
  await retitle('받은편지함')
  await expect.poll(calls).toEqual(['16 안 읽은 알림 3개', '0 '])
})

test('사이트의 아이콘을 보여 주고, 다시 켜도 남는다', async () => {
  await start()
  await expect(shell.locator('.sidebar .site-icon')).toHaveText('A')
  await openSite()
  await addIcon('icon.png')
  await expect.poll(iconWidth).toBe(2)

  await app.close()
  await start()
  await expect.poll(iconWidth).toBe(2)
})

test('안 읽은 수가 늘어난 사이트를 알림에 모으고, 누르면 그 사이트로 간다', async () => {
  await start()
  await openSite()
  await retitle('(2) 받은편지함')
  await expect(shell.locator('.sidebar .unread')).toHaveText('2')
  // 버튼이 늘어도 '사이트 추가'의 글자가 잘리지 않는다.
  const addSite = shell.locator('.add-site')
  expect(await addSite.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true)

  await shell.getByRole('button', { name: '알림', exact: true }).click()
  const dialog = shell.getByRole('dialog', { name: '알림' })
  const row = dialog.getByRole('listitem')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('alpha')
  await expect(row).toContainText('안 읽음 2')
  await row.getByRole('button').click()
  await expect(dialog).toHaveCount(0)
})
