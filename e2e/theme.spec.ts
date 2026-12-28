import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp } from './helpers'

let userData: string
let app: ElectronApplication
let shell: Page

async function start(): Promise<void> {
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정', exact: true })).toBeVisible()
}

const sideColor = (): Promise<string> =>
  shell.locator('.shell').evaluate((node) => getComputedStyle(node).backgroundColor)

test.beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('설정에서 어둡게 바꾸면 바로 바뀌고, 다시 켜도 그대로다', async () => {
  await start()
  expect(await sideColor()).toBe('rgb(244, 246, 248)')
  await shell.getByRole('button', { name: '설정', exact: true }).click()
  await shell.getByRole('combobox', { name: '화면 밝기' }).selectOption('dark')
  await expect.poll(sideColor).toBe('rgb(24, 29, 35)')
  expect(await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors)).toBe(true)
  await app.close()
  await start()
  await expect.poll(sideColor).toBe('rgb(24, 29, 35)')
})
