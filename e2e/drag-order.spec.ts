import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { startFixture, type Fixture } from './fixtures/server'
import { launchApp, tryInSite } from './helpers'

let userData: string
let fixture: Fixture
let app: ElectronApplication
let shell: Page

/** 1x1 PNG. 실제처럼 타일의 아이콘이 그림인 상태로 끈다. */
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = (id: string, order: number, more: object = {}): object => {
    const place = { url: `https://${id}.example.com/`, scope: '', project: null, env: 'common' }
    return { id, name: id, color: 'navy', order, ...flags, ...place, ...more }
  }
  const sites = [
    site('aaa', 0),
    site('bbb', 1),
    site('ccc', 2),
    site('one', 3, { project: 'ATLAS', env: 'dev' }),
    site('two', 4, { project: 'ATLAS', env: 'dev' }),
    site('zzz', 5, { project: 'ZEUS', env: 'dev' })
  ]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  const icons = Object.fromEntries(
    ['aaa', 'bbb', 'ccc', 'one', 'two', 'zzz'].map((id) => [
      id,
      { origin: `https://${id}.example.com`, icon: PNG }
    ])
  )
  await writeFile(join(userData, 'icons.json'), JSON.stringify(icons))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const sidebar = (): Locator => shell.getByRole('complementary')
const entry = (name: string): Locator => sidebar().getByRole('button', { name, exact: true })
const order = async (): Promise<string[]> =>
  (await shell.evaluate(() => window.hub.getState())).sites.map((site) => site.id)

/** 사람이 끄는 것처럼 누른 채 조금씩 옮긴다. */
async function drag(from: Locator, to: Locator): Promise<void> {
  const start = (await from.boundingBox())!
  const end = (await to.boundingBox())!
  await shell.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await shell.mouse.down()
  await shell.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 })
  await shell.mouse.up()
}

test('공통 업무 타일을 끌어 놓으면 두 타일이 자리를 바꾼다', async () => {
  await drag(entry('aaa'), entry('ccc'))
  await expect.poll(order).toEqual(['ccc', 'bbb', 'aaa', 'one', 'two', 'zzz'])
})

test('파비콘 그림을 잡고, 사이트를 열어 둔 채로 끌어도 순서가 바뀐다', async () => {
  const url = `${fixture.url}/open/`
  await shell.evaluate((address) => window.hub.submitAddress(address), url)
  await expect.poll(() => tryInSite(app, url, 'document.readyState')).toBe('complete')
  const icon = sidebar().locator('.tile img.favicon').first()
  await expect(icon).toBeVisible()
  await drag(icon, entry('ccc'))
  await expect.poll(order).toEqual(['ccc', 'bbb', 'aaa', 'one', 'two', 'zzz'])
})

test('폴더 안의 사이트를 끌어 놓아 순서를 바꾼다', async () => {
  await drag(entry('two'), entry('one'))
  await expect.poll(order).toEqual(['aaa', 'bbb', 'ccc', 'two', 'one', 'zzz'])
})

test('폴더 이름을 끌어 놓아 폴더 순서를 바꾼다', async () => {
  const folder = (name: string): Locator => sidebar().getByRole('button', { name, exact: true })
  await drag(folder('ZEUS'), folder('ATLAS'))
  await expect.poll(order).toEqual(['aaa', 'bbb', 'ccc', 'zzz', 'one', 'two'])
})
