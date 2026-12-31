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

const chatUrl = (): string => `${fixture.url}/chat/`

async function start(alerts: object = {}): Promise<void> {
  const flags = { favorite: false, notify: true, autoOpen: false }
  const site = { id: 'chat', name: '채팅', url: chatUrl(), scope: '', project: null }
  const sites = [{ ...site, env: 'common', color: 'navy', order: 0, ...flags }]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  const settings = { chatSiteId: 'chat', alerts: { sound: false, seconds: 0, ...alerts } }
  await writeFile(join(userData, 'settings.json'), JSON.stringify(settings))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect.poll(() => tryInSite(app, chatUrl(), 'typeof window.siteHub')).toBe('object')
  await inSite(app, chatUrl(), 'siteHub.onNotificationClick((room, id) => { window.opened = room + "/" + id }); true')
}

const notify = (message: object): Promise<unknown> => {
  const full = { id: 'm1', room: 'r1', title: '개발팀', body: '회의 자료 확인 부탁드립니다.', ...message }
  return inSite(app, chatUrl(), `siteHub.notify(${JSON.stringify(full)}); true`)
}

const toastPage = (): Page | undefined => app.windows().find((page) => page.url().includes('toast.html'))

async function toast(): Promise<Page> {
  await expect.poll(() => toastPage() !== undefined).toBe(true)
  return toastPage()!
}

/** url에 part가 들어 있는 창의 상태. 없으면 null이다. */
const windowState = (part: string): Promise<{ visible: boolean; focusable: boolean; height: number } | null> =>
  app.evaluate(({ BrowserWindow }, part) => {
    const found = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes(part))
    if (!found) return null
    return { visible: found.isVisible(), focusable: found.isFocusable(), height: found.getBounds().height }
  }, part)
const isVisible = async (part: string): Promise<boolean> => (await windowState(part))?.visible ?? false

const closeShell = (): Promise<void> =>
  app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().endsWith('/index.html'))?.close()
  })

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('새 메시지를 알림 창에 띄우고, 누르면 채팅을 열어 그 방으로 간다', async () => {
  await start()
  await notify({ sender: '홍길동', body: '<img src=x onerror=alert(1)> 확인' })
  await notify({ id: 'm2', room: 'r2', title: '김철수', body: '점심 같이 드실래요?' })
  const page = await toast()
  await expect(page.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByRole('listitem').first()).toContainText('홍길동: <img src=x onerror=alert(1)> 확인')
  await expect.poll(() => windowState('toast.html')).toEqual({ visible: true, focusable: false, height: 206 })

  await page.getByRole('button', { name: '김철수' }).click()
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await expect.poll(() => tryInSite(app, chatUrl(), 'window.opened')).toBe('r2/m2')
  await expect
    .poll(() => tryInSite(app, `${shell.url().replace('index.html', 'chat.html')}?part=frame`, 'document.visibilityState'))
    .toBe('visible')

  await page.getByRole('button', { name: '알림 닫기' }).click()
  await expect.poll(() => isVisible('toast.html')).toBe(false)
})

test('설정에서 위치를 고르면 떠 있는 알림도 그 자리로 옮긴다', async () => {
  await start()
  /** 작업 영역의 왼쪽, 위, 오른쪽, 아래 끝까지 남은 거리. */
  const gaps = (): Promise<number[]> =>
    app.evaluate(({ BrowserWindow, screen }) => {
      const found = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes('toast.html'))
      if (!found) return []
      const { x, y, width, height } = found.getBounds()
      const { workArea: area } = screen.getPrimaryDisplay()
      return [x - area.x, y - area.y, area.x + area.width - x - width, area.y + area.height - y - height]
    })
  await notify({})
  const page = await toast()
  await expect.poll(async () => (await gaps()).slice(2)).toEqual([0, 0])
  await shell.getByRole('button', { name: '설정', exact: true }).click()
  const position = shell.getByRole('dialog', { name: '설정' }).getByLabel('알림이 뜨는 위치')
  await position.selectOption('왼쪽 위')
  await expect.poll(async () => (await gaps()).slice(0, 2)).toEqual([0, 0])
  await position.selectOption('가운데 아래')
  await expect.poll(async () => { const [left = 0, , right = 9, bottom] = await gaps(); return [Math.abs(left - right) <= 1, bottom] }).toEqual([true, 0])
  await page.getByRole('button', { name: '알림 닫기' }).click()
  await expect.poll(() => isVisible('toast.html')).toBe(false)
  expect(await shell.evaluate(async () => (await window.hub.getAlerts()).position)).toBe('bottom-center')
})

test('정한 시간이 지나면 사라지고, 읽은 방의 알림은 바로 내린다', async () => {
  await start({ seconds: 4 })
  await notify({})
  await expect.poll(() => isVisible('toast.html')).toBe(true)
  await inSite(app, chatUrl(), "siteHub.dismiss('r1'); true")
  await expect.poll(() => isVisible('toast.html'), { timeout: 2000 }).toBe(false)
  await notify({ id: 'm2' })
  await expect.poll(() => isVisible('toast.html')).toBe(true)
  await expect.poll(() => isVisible('toast.html'), { timeout: 8000 }).toBe(false)
})

test('알림을 누른 뒤에 온 다음 알림도 시간이 지나면 사라지고, 누를 수 있다', async () => {
  await start({ seconds: 4 })
  await notify({})
  await (await toast()).getByRole('button', { name: '개발팀' }).click()
  await expect.poll(() => tryInSite(app, chatUrl(), 'window.opened')).toBe('r1/m1')
  await notify({ id: 'm2', room: 'r2' })
  await expect.poll(() => isVisible('toast.html')).toBe(true)
  await expect.poll(() => isVisible('toast.html'), { timeout: 6000 }).toBe(false)
  await notify({ id: 'm3', room: 'r3' })
  await (await toast()).getByRole('button', { name: '개발팀' }).click()
  await expect.poll(() => tryInSite(app, chatUrl(), 'window.opened')).toBe('r3/m3')
})

test('창을 닫아도 남아서 알리고, 알림을 누르면 창이 돌아온다', async () => {
  await start()
  await closeShell()
  await expect.poll(() => isVisible('index.html')).toBe(false)
  const page = await toast()
  await expect(page.getByRole('listitem')).toContainText('창을 닫아도 알림을 받습니다.')
  await notify({})
  await page.getByRole('button', { name: '개발팀' }).click()
  await expect.poll(() => isVisible('index.html')).toBe(true)
  await expect.poll(() => tryInSite(app, chatUrl(), 'window.opened')).toBe('r1/m1')

  // 숨은 채로도 끝낼 수 있어야 한다.
  await closeShell()
  await expect.poll(() => isVisible('index.html')).toBe(false)
  const ended = app.waitForEvent('close', { timeout: 10_000 })
  await app.evaluate(({ app }) => setImmediate(() => app.quit())).catch(() => undefined)
  await ended
})

test('설정에서 미리 보고, 트레이에 남기를 끄면 창을 닫을 때 앱이 끝난다', async () => {
  await start()
  await shell.getByRole('button', { name: '설정', exact: true }).click()
  const settings = shell.getByRole('dialog', { name: '설정' })
  await settings.getByRole('button', { name: '미리 보기' }).click()
  await expect((await toast()).getByRole('listitem')).toContainText('새 메시지가 오면 이렇게 보입니다.')
  await settings.getByLabel('창을 닫아도 끝내지 않고 알림 받기').uncheck()
  await expect.poll(() => shell.evaluate(async () => (await window.hub.getAlerts()).keepInTray)).toBe(false)
  const ended = app.waitForEvent('close', { timeout: 10_000 })
  await closeShell().catch(() => undefined)
  await ended
})

test('알림을 보낸 뒤 페이지를 새로 열어도, 준비되면 그 방으로 간다', async () => {
  await start()
  await notify({})
  const page = await toast()
  await inSite(app, chatUrl(), 'window.old = true; location.reload(); true')
  await expect.poll(() => tryInSite(app, chatUrl(), 'typeof window.siteHub + typeof window.old')).toBe('objectundefined')
  await page.getByRole('button', { name: '개발팀' }).click()
  await expect(shell.getByText('새로고침(Ctrl+R)하면')).toBeVisible()
  await inSite(app, chatUrl(), 'siteHub.onNotificationClick((room, id) => { window.opened = room + "/" + id }); true')
  await expect.poll(() => tryInSite(app, chatUrl(), 'window.opened')).toBe('r1/m1')
})

test('안쪽 frame에는 알림 기능이 없다', async () => {
  await start()
  await inSite(app, chatUrl(), `document.body.append(Object.assign(document.createElement('iframe'), { src: '/chat/inner' })); true`)
  await expect
    .poll(() => tryInSite(app, chatUrl(), "frames[0]?.document.readyState + typeof frames[0]?.siteHub"))
    .toBe('completeundefined')
})
