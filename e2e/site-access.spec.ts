import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import type { SiteInput } from '../src/shared/types'
import { startFixture, startUntrustedFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp, tryInSite } from './helpers'
import { natives, popups, stubNatives } from './popup-helpers'

let plain: Fixture
let untrusted: Fixture
/** 개발과 운영이 경로로만 나뉜 서버. */
let shared: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const devUrl = (): string => `${plain.url}/dev/`
/** 탭에 여는 주소. 팝업의 주소와 앞부분이 겹치지 않아야 한다. */
const devHome = (): string => `${devUrl()}home`
const secureUrl = (): string => `${untrusted.url}/dev/`

function savedSite(id: string, url: string, overrides: object = {}): object {
  const flags = { favorite: false, notify: false, autoOpen: false }
  const place = { url, scope: '', project: null, env: 'dev', order: 0 }
  return { id, name: id, color: 'navy', ...flags, ...place, ...overrides }
}

test.beforeEach(async () => {
  plain = await startFixture(0)
  untrusted = await startUntrustedFixture()
  shared = await startUntrustedFixture()
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const sites = [
    savedSite('dev', devUrl(), { notify: true }),
    savedSite('quiet', `${plain.url}/quiet/`),
    savedSite('secure', secureUrl()),
    savedSite('shared-dev', `${shared.url}/dev/`),
    savedSite('shared-prod', `${shared.url}/prod/`, { env: 'prod' })
  ]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  // 실제 마이크를 쓰지 않는다. 장치가 없는 PC에서도 같은 결과가 나온다.
  app = await launchApp(userData, ['--use-fake-device-for-media-stream'])
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await Promise.all([plain.close(), untrusted.close(), shared.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())
const shown = (url: string, js: string): Promise<unknown> => tryInSite(app, url, js)
const request = (id: string, url: string): Promise<void> =>
  shell.evaluate(([siteId, to]) => window.hub.openSite(siteId, to), [id, url] as const)

async function open(id: string, url: string): Promise<void> {
  await request(id, url)
  await expect.poll(() => shown(url, 'document.readyState')).toBe('complete')
}

const PERMISSIONS = `Promise.all([
  Notification.requestPermission(),
  navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'granted', (error) => error.name),
  navigator.mediaDevices.getDisplayMedia().then(() => 'granted', (error) => error.name),
  new Promise((done) => navigator.geolocation.getCurrentPosition(() => done('granted'), (e) => done(e.code)))
]).then((results) => [Notification.permission, ...results])`

test('권한은 정책대로만 허용하고, 마이크는 사이트와 주소를 보여 주고 묻는다', async () => {
  await stubNatives(app)
  await open('dev', devUrl())
  const [now, notification, microphone, screen, location] = await inSite<unknown[]>(app, devUrl(), PERMISSIONS)
  expect([now, notification, location]).toEqual(['granted', 'granted', 1])
  expect(microphone).toBe('NotAllowedError')
  expect(screen).not.toBe('granted')
  const { asked } = await natives(app)
  expect(asked).toHaveLength(1)
  expect(asked[0]).toMatchObject({ defaultId: 0, cancelId: 0 })
  expect(asked[0].message).toContain('마이크')
  expect(`${asked[0].message}\n${asked[0].detail}`).toContain('dev')
  expect(asked[0].detail).toContain(plain.url)

  await stubNatives(app, 1)
  const [, , allowed] = await inSite<unknown[]>(app, devUrl(), PERMISSIONS)
  expect(allowed).toBe('granted')

  const quiet = `${plain.url}/quiet/`
  await open('quiet', quiet)
  expect(await inSite(app, quiet, 'Notification.requestPermission()')).toBe('denied')
})

test('임시 탭과 그 팝업에는 묻지도 않고 거부한다', async () => {
  await stubNatives(app)
  const temp = `${plain.url}/temp/home`
  const popup = `${plain.url}/temp/doc`
  await shell.evaluate((url) => window.hub.submitAddress(url), temp)
  await expect.poll(() => shown(temp, 'document.readyState')).toBe('complete')
  await inSite(app, temp, "window.open('doc', 'pop', 'width=300,height=300'); true")
  await expect.poll(() => shown(popup, 'document.readyState')).toBe('complete')
  for (const url of [temp, popup]) {
    const [now, notification, microphone] = await inSite<unknown[]>(app, url, PERMISSIONS)
    expect([now, notification, microphone]).toEqual(['denied', 'denied', 'NotAllowedError'])
  }
  expect((await natives(app)).asked).toEqual([])
})

test('인증서 오류는 취소하면 차단하고, 승인하면 실행하는 동안 다시 묻지 않는다', async () => {
  await stubNatives(app, 0)
  await request('secure', secureUrl())
  await expect.poll(async () => (await state()).notice).toContain('ERR_CERT')
  const [question] = (await natives(app)).asked
  expect(question).toMatchObject({ defaultId: 0, cancelId: 0 })
  expect(question.buttons[0]).toBe('취소')
  expect(question.detail).toContain(secureUrl())
  expect(question.detail).toMatch(/sha256\//)
  expect(await shown(secureUrl(), "document.getElementById('who') !== null")).not.toBe(true)

  await stubNatives(app, 1)
  await open('secure', secureUrl())
  await expect.poll(() => shown(secureUrl(), "document.getElementById('who') !== null")).toBe(true)
  await open('secure', `${untrusted.url}/login`)
  expect((await natives(app)).asked).toHaveLength(1)
})

test('운영 사이트와, 운영과 주소를 함께 쓰는 개발 사이트의 인증서 오류는 묻지 않고 차단한다', async () => {
  await stubNatives(app, 1)
  for (const path of ['dev', 'prod']) {
    await request(`shared-${path}`, `${shared.url}/${path}/`)
    await expect.poll(async () => (await state()).notice).toContain('ERR_CERT')
  }
  // 개발 탭에서 운영 경로로 가도 마찬가지다.
  await request('shared-dev', `${shared.url}/prod/x`)
  await expect.poll(async () => (await state()).notice).toContain('ERR_CERT')
  expect(await shown(shared.url, "document.getElementById('who') !== null")).not.toBe(true)
  expect((await natives(app)).asked).toEqual([])
})

test('승인한 개발 서버에 운영 사이트를 등록하면 같은 탭에서도 운영 화면이 열리지 않는다', async () => {
  await stubNatives(app, 1)
  await open('secure', secureUrl())
  const who = "document.getElementById('who') !== null"
  await expect.poll(() => shown(secureUrl(), who)).toBe(true)
  const prod = { ...savedSite('new-prod', `${untrusted.url}/prod/`, { env: 'prod' }) } as SiteInput
  expect(await shell.evaluate((input) => window.hub.createSite(input), prod)).toMatchObject({ ok: true })
  // 이미 열린 화면이 보내는 요청도 앞서 받아들인 연결을 다시 쓰지 못한다.
  const fetched = "fetch('/prod/x').then(() => 'opened', () => 'blocked')"
  expect(await inSite(app, secureUrl(), fetched)).toBe('blocked')
  await request('secure', `${untrusted.url}/prod/x`)
  await expect.poll(async () => (await state()).notice).toContain('ERR_CERT')
  expect(await shown(`${untrusted.url}/prod/`, who)).not.toBe(true)
  expect((await natives(app)).asked).toHaveLength(1)
})

/** 저장 위치를 묻는 창이 뜨지 않게 받는 곳을 정한다. */
const saveDownloadsTo = (path: string): Promise<void> =>
  app.evaluate(({ session }, path) => {
    session.fromPartition('persist:site-dev').on('will-download', (_event, item) => item.setSavePath(path))
  }, path)

test('파일을 내려받고, 내려받기만 하는 팝업과 새 탭은 남지 않는다', async () => {
  await stubNatives(app)
  const saved = join(userData, 'report.txt')
  await open('dev', devHome())
  await saveDownloadsTo(saved)
  await inSite(app, devHome(), "setTimeout(() => { location.href = 'download' }); true")
  await expect.poll(() => readFile(saved, 'utf8').catch(() => null)).toBe('report-body')
  expect(await inSite(app, devHome(), "document.getElementById('who') !== null")).toBe(true)

  await rm(saved)
  await inSite(app, devHome(), "window.open('download', 'file', 'width=300,height=300'); true")
  await expect.poll(() => readFile(saved, 'utf8').catch(() => null)).toBe('report-body')
  await expect.poll(async () => (await popups(app)).length).toBe(0)

  await rm(saved)
  const tabs = async (): Promise<number> =>
    (await shell.evaluate(() => window.hub.getState())).tabs.length
  await inSite(app, devHome(), "window.open('download'); true")
  await expect.poll(() => readFile(saved, 'utf8').catch(() => null)).toBe('report-body')
  await expect.poll(tabs).toBe(1)
})

test('PDF를 탭과 팝업에서 본다', async () => {
  await stubNatives(app)
  const pdf = `${devUrl()}report.pdf`
  /** 내장 PDF 보기의 frame이 있는지 본다. */
  const viewers = (): Promise<number> =>
    app.evaluate(({ webContents }, url) =>
      webContents
        .getAllWebContents()
        .filter((contents) => contents.getURL() === url)
        .filter((contents) =>
          contents.mainFrame.framesInSubtree.some((frame) => frame.url.startsWith('chrome-extension://'))
        ).length, pdf)
  await open('dev', devHome())
  await inSite(app, devHome(), `window.open('${pdf}'); true`)
  await expect.poll(viewers).toBe(1)
  await request('dev', pdf)
  await expect.poll(viewers).toBe(2)
})

test('고른 파일을 올린다', async () => {
  await stubNatives(app)
  const upload = `${devUrl()}upload`
  const file = join(userData, 'attach.txt')
  await writeFile(file, 'hello')
  await open('dev', upload)
  await app.evaluate(
    async ({ webContents }, { url, file }) => {
      const contents = webContents.getAllWebContents().find((found) => found.getURL() === url)!
      contents.debugger.attach()
      const { root } = await contents.debugger.sendCommand('DOM.getDocument')
      const input = { nodeId: root.nodeId, selector: 'input' }
      const { nodeId } = await contents.debugger.sendCommand('DOM.querySelector', input)
      await contents.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [file] })
      contents.debugger.detach()
    },
    { url: upload, file }
  )
  await inSite(app, upload, "setTimeout(() => document.querySelector('form').submit()); true")
  await expect.poll(() => shown(upload, "document.getElementById('received').textContent")).toBe('attach.txt')
})
