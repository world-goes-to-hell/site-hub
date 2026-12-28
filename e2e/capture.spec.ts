import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp, pressIn } from './helpers'

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const url = (): string => `${fixture.url}/aaa/`

/** 사용자의 클립보드와 폴더를 건드리지 않게 바꿔 놓고, 복사한 그림을 돌려준다. */
async function fakeOutputs(savePath: string): Promise<void> {
  await app.evaluate(({ clipboard, dialog }, path) => {
    const seen = globalThis as { copied?: string }
    Object.assign(clipboard, {
      write: async ([item]: Electron.ClipboardItem[]) => {
        const blob = await item.getType<'image/png'>('image/png')
        seen.copied = Buffer.from(await blob.arrayBuffer()).toString('base64')
      }
    })
    Object.assign(dialog, { showSaveDialog: async () => ({ canceled: false, filePath: path }) })
  }, savePath)
}

const copied = (): Promise<string | undefined> =>
  app.evaluate(() => (globalThis as { copied?: string }).copied)

/** 그림의 한 점의 색. 자리는 너비와 높이에 대한 비율이다. */
const colorAt = (x: number, y: number): Promise<number[]> =>
  shell.locator('.dialog-capture canvas').evaluate(
    (node, [left, top]) => {
      const canvas = node as HTMLCanvasElement
      const at = [Math.round(canvas.width * left), Math.round(canvas.height * top)] as const
      return [...canvas.getContext('2d')!.getImageData(...at, 1, 1).data.slice(0, 3)]
    },
    [x, y]
  )

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = { id: 'a', name: 'a', url: url(), scope: '', project: null, env: 'common', color: 'navy', order: 0 }
  await writeFile(join(userData, 'sites.json'), JSON.stringify([{ ...site, ...flags }]))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정', exact: true })).toBeVisible()
  await shell.evaluate(() => window.hub.openSite('a'))
  await expect.poll(() => inSite(app, url(), 'document.readyState').catch(() => '')).toBe('complete')
  await inSite(app, url(), "document.body.style.background = 'rgb(0, 128, 0)'")
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('화면을 캡처해 가릴 곳을 칠하고, 되돌리고, 복사하거나 저장한다', async () => {
  const savePath = join(userData, 'shot.png')
  await fakeOutputs(savePath)
  await pressIn(app, url(), 'S', ['control', 'shift'])
  const dialog = shell.getByRole('dialog', { name: '화면 캡처' })
  await expect(dialog).toBeVisible()
  await expect.poll(() => colorAt(0.5, 0.5)).toEqual([0, 128, 0])

  await dialog.getByRole('button', { name: '가리기' }).click()
  const box = (await dialog.locator('canvas').boundingBox())!
  const drag = async (): Promise<void> => {
    await shell.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4)
    await shell.mouse.down()
    await shell.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 4 })
    await shell.mouse.up()
  }
  await drag()
  await expect.poll(() => colorAt(0.5, 0.5)).toEqual([92, 102, 117])
  await shell.keyboard.press('Control+z')
  await expect.poll(() => colorAt(0.5, 0.5)).toEqual([0, 128, 0])
  await drag()

  await dialog.getByRole('button', { name: '복사' }).click()
  await expect(dialog).toHaveCount(0)
  expect((await copied())?.startsWith('iVBORw0KGgo')).toBe(true)

  await shell.getByRole('button', { name: '화면 캡처' }).click()
  await dialog.getByRole('button', { name: '파일로 저장' }).click()
  await expect(dialog).toHaveCount(0)
  expect((await readFile(savePath)).subarray(1, 4).toString()).toBe('PNG')
})
