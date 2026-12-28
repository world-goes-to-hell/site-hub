import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { AppState } from '../src/shared/ipc-shell'
import { startFixture, type Fixture } from './fixtures/server'
import { launchApp } from './helpers'

let fixture: Fixture
let outside: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const BUTTON = 'chat.html?part=fab'
const FRAME = 'chat.html?part=frame'
const SWIRL = 'chat.html?part=swirl'
const chatUrl = (): string => `${fixture.url}/bbb/login`

function savedSite(id: string, path: string, order: number): object {
  const flags = { favorite: false, notify: false, autoOpen: false }
  const url = `${fixture.url}${path}`
  return { id, name: id, url, scope: '', project: null, env: 'common', color: 'navy', order, ...flags }
}

async function start(chatSiteId: string | null = 'chat'): Promise<void> {
  await writeFile(join(userData, 'settings.json'), JSON.stringify({ chatSiteId }))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
}

const state = (): Promise<AppState> => shell.evaluate(() => window.hub.getState())

/** 주소에 part가 들어 있는 화면에서 js를 실행한다. 없거나 이동하는 중이면 null이다. */
const inView = (part: string, js: string): Promise<unknown> =>
  app
    .evaluate(
      ({ webContents }, target) => {
        const found = webContents.getAllWebContents().find((c) => c.getURL().includes(target.part))
        return found ? found.executeJavaScript(target.js, true) : null
      },
      { part, js }
    )
    .catch(() => null)

/** 창에 붙은 화면. order가 클수록 위에 있다. */
const view = (
  part: string
): Promise<{ visible: boolean; order: number; bounds: Electron.Rectangle } | null> =>
  app.evaluate(({ BrowserWindow }, part) => {
    const children = BrowserWindow.getAllWindows()[0].contentView.children
    const order = children.findIndex((child) =>
      (child as Electron.WebContentsView).webContents.getURL().includes(part)
    )
    if (order < 0) return null
    const found = children[order]
    return { visible: found.getVisible(), order, bounds: found.getBounds() }
  }, part)

const visible = async (part: string): Promise<boolean> => (await view(part))?.visible ?? false

const press = (selector: string, part = BUTTON): Promise<unknown> =>
  inView(part, `document.querySelector('${selector}').click(); true`)

/** 버튼이 상태를 받아 그려진 뒤에 누른다. */
async function openPanel(): Promise<void> {
  await expect.poll(() => inView(BUTTON, "document.querySelector('#fab').ariaLabel")).toBe('chat 열기')
  await press('#fab')
  await expect.poll(() => visible(FRAME)).toBe(true)
  // 소용돌이가 남아 있으면 창을 누를 수 없다.
  await expect.poll(() => visible(SWIRL)).toBe(false)
  const gap = async (): Promise<number> => {
    const [frame, button] = await Promise.all([view(FRAME), view(BUTTON)])
    return button!.bounds.y - frame!.bounds.y - frame!.bounds.height
  }
  await expect.poll(gap).toBe(8)
}

test.beforeEach(async () => {
  fixture = await startFixture(0)
  outside = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const sites = [savedSite('a', '/aaa/', 0), savedSite('chat', '/bbb/login', 1)]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await Promise.all([fixture.close(), outside.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('설정에서 고르면 버튼이 생기고, 사용 안 함이면 사라진다', async () => {
  await start(null)
  expect(await view(BUTTON)).toBeNull()
  await shell.getByRole('button', { name: '설정' }).click()
  const select = shell.getByRole('combobox', { name: '빠른 채팅 사이트' })
  await select.selectOption({ label: 'chat' })
  await shell.getByRole('button', { name: '닫기', exact: true }).click()
  await expect.poll(() => visible(BUTTON)).toBe(true)
  await shell.evaluate(() => window.hub.setChatSite(null))
  await expect.poll(() => view(BUTTON)).toBeNull()
})

test('버튼으로 창을 열고 닫는다', async () => {
  await start()
  await expect.poll(() => visible(BUTTON)).toBe(true)
  expect(await visible(FRAME)).toBe(false)
  await openPanel()
  const [frame, page, button] = await Promise.all([view(FRAME), view('/bbb/'), view(BUTTON)])
  expect(page?.visible).toBe(true)
  expect(page!.order).toBeGreaterThan(frame!.order)
  expect(frame!.bounds.y + frame!.bounds.height).toBeLessThan(button!.bounds.y)
  await press('#close', FRAME)
  await expect.poll(() => visible(FRAME)).toBe(false)
  expect(await visible('/bbb/')).toBe(false)
  expect((await state()).tabs).toEqual([])
})

test('소용돌이로 여닫고, 움직이는 중에 다시 눌러도 마지막에 누른 대로 된다', async () => {
  // 보이고 숨은 순서를 적어 둔다.
  const record = (): Promise<void> =>
    app.evaluate(({ BrowserWindow }) => {
      const log: string[] = []
      Object.assign(globalThis, { swirlLog: log })
      for (const child of BrowserWindow.getAllWindows()[0].contentView.children) {
        const url = (child as Electron.WebContentsView).webContents.getURL()
        const name = /part=(frame|swirl)/.exec(url)?.[1]
        if (!name) continue
        const setVisible = child.setVisible.bind(child)
        child.setVisible = (next: boolean) => {
          if (next !== child.getVisible()) log.push(`${name} ${next ? '보임' : '숨음'}`)
          setVisible(next)
        }
      }
    })
  const log = (): Promise<string[]> =>
    app.evaluate(() => (globalThis as unknown as { swirlLog: string[] }).swirlLog.splice(0))
  await start()
  await expect.poll(() => visible(BUTTON)).toBe(true)
  await record()
  await openPanel()
  expect(await log()).toEqual(['swirl 보임', 'frame 보임', 'swirl 숨음'])
  expect(await inView(SWIRL, "document.querySelector('#swirl').width > 300")).toBe(true)

  await press('#fab')
  await expect.poll(() => visible(FRAME)).toBe(false)
  await expect.poll(() => visible(SWIRL)).toBe(false)
  expect(await log()).toEqual(['swirl 보임', 'frame 숨음', 'swirl 숨음'])

  await inView(BUTTON, "for (let i = 0; i < 3; i += 1) document.querySelector('#fab').click(); true")
  await expect.poll(() => visible(FRAME)).toBe(true)
  await expect.poll(() => visible(SWIRL)).toBe(false)
  expect(await visible('/bbb/')).toBe(true)
})

test('테두리를 끌어 크기를 바꾸면 다시 켜도 그대로이고, 더블클릭하면 처음 크기가 된다', async () => {
  // 창 틀에 진짜 입력 이벤트를 보낸다. 창이 움직이므로 화면 좌표도 함께 준다.
  const mouse = (type: string, x: number, y: number, clickCount = 1): Promise<void> =>
    app.evaluate(
      ({ webContents }, [part, type, x, y, clickCount]) => {
        const frame = webContents.getAllWebContents().find((c) => c.getURL().includes(part as string))
        const at = { x: x as number, y: y as number, globalX: x as number, globalY: y as number }
        const modifiers = type === 'mouseUp' ? [] : ['leftbuttondown']
        const event = { type, ...at, button: 'left', clickCount, modifiers }
        frame!.sendInputEvent(event as Electron.MouseInputEvent)
      },
      [FRAME, type, x, y, clickCount] as const
    )
  const size = async (): Promise<number[]> => {
    const { bounds } = (await view(FRAME))!
    return [bounds.width, bounds.height]
  }
  const saved = async (): Promise<unknown> =>
    JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8')).chatSize

  await start()
  await openPanel()
  const before = (await view(FRAME))!.bounds
  await mouse('mouseDown', 3, 3)
  await mouse('mouseMove', -57, 43)
  await mouse('mouseUp', -57, 43)
  const changed = { width: before.width + 60, height: before.height - 40 }
  await expect.poll(size).toEqual([changed.width, changed.height])
  const after = (await view(FRAME))!.bounds
  expect([after.x + after.width, after.y + after.height]).toEqual([
    before.x + before.width,
    before.y + before.height
  ])
  expect((await view('/bbb/'))!.bounds.width).toBe(changed.width - 12)
  await expect.poll(saved).toEqual(changed)

  await app.close()
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await openPanel()
  await expect.poll(size).toEqual([changed.width, changed.height])

  for (const clickCount of [1, 2]) {
    await mouse('mouseDown', 2, 200, clickCount)
    await mouse('mouseUp', 2, 200, clickCount)
  }
  await expect.poll(saved).toEqual({ width: 390, height: 720 })
  await expect.poll(size).toEqual([before.width, before.height])
})

test('버튼을 끌면 자리가 바뀌고 창은 열리지 않으며, 다시 켜도 그 자리다', async () => {
  // 버튼 화면이 함께 움직이므로 누른 자리는 그대로 두고 화면 좌표만 바꾼다.
  const mouse = (part: string, type: string, at: [number, number], by: [number, number]) =>
    app.evaluate(
      ({ webContents }, [part, type, [x, y], [dx, dy]]) => {
        const found = webContents.getAllWebContents().find((c) => c.getURL().includes(part))
        const modifiers = type === 'mouseUp' ? [] : ['leftbuttondown']
        const event = { type, x, y, globalX: 500 + dx, globalY: 500 + dy, button: 'left', clickCount: 1 }
        found!.sendInputEvent({ ...event, modifiers } as Electron.MouseInputEvent)
      },
      [part, type, at, by] as const
    )
  const drag = async (part: string, at: [number, number], by: [number, number]): Promise<void> => {
    await mouse(part, 'mouseDown', at, [0, 0])
    await mouse(part, 'mouseMove', at, by)
    await mouse(part, 'mouseUp', at, by)
  }
  const place = async (part: string): Promise<Electron.Rectangle> => (await view(part))!.bounds
  const saved = async (): Promise<unknown> =>
    JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8')).chatSpot
  const area = async () => (await shell.getByRole('main').boundingBox())!

  await start()
  await expect.poll(() => inView(BUTTON, "document.querySelector('#fab').ariaLabel")).toBe('chat 열기')
  await drag(BUTTON, [28, 28], [-3000, -3000])
  const main = await area()
  await expect.poll(saved).toEqual({ x: 0, y: 0 })
  expect(await place(BUTTON)).toMatchObject({ x: main.x + 16, y: main.y + 16 })
  expect(await visible(FRAME)).toBe(false)

  await app.close()
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect.poll(() => inView(BUTTON, "document.querySelector('#fab').ariaLabel")).toBe('chat 열기')
  await expect.poll(() => visible(BUTTON)).toBe(true)
  const button = await place(BUTTON)
  expect(button).toMatchObject({ x: main.x + 16, y: main.y + 16 })

  // 조금 흔들린 것은 누른 것이다. 창은 버튼 아래에 왼쪽을 맞춰 열린다.
  await drag(BUTTON, [28, 28], [2, 1])
  await expect.poll(() => visible(FRAME)).toBe(true)
  await expect.poll(async () => (await place(FRAME)).y).toBe(button.y + 64)
  const before = await place(FRAME)
  expect(before.x).toBe(button.x)

  // 버튼의 반대쪽인 오른쪽 테두리를 끌면 커진다.
  await drag(FRAME, [before.width - 3, 200], [70, 0])
  await expect.poll(async () => (await place(FRAME)).width).toBe(before.width + 70)
  expect((await place(FRAME)).x).toBe(before.x)

  // 창을 연 채로 옮기면 놓은 뒤 버튼을 따라 다시 보인다.
  await drag(BUTTON, [28, 28], [3000, 3000])
  await expect.poll(saved).toEqual({ x: 1, y: 1 })
  await expect.poll(() => visible(FRAME)).toBe(true)
  const [frame, moved] = [await place(FRAME), await place(BUTTON)]
  expect([frame.x + frame.width, frame.y + frame.height + 8]).toEqual([moved.x + 56, moved.y])
})

test('안 읽은 수를 버튼에 표시한다', async () => {
  await start()
  const badge = "document.querySelector('.badge').hidden ? '' : document.querySelector('.badge').textContent"
  await expect.poll(() => inView('/bbb/', "document.forms.length > 0")).toBe(true)
  await inView('/bbb/', "document.title = '읽지 않은 메시지 3개 - 시험'; true")
  await expect.poll(() => inView(BUTTON, badge)).toBe('3')
  await inView('/bbb/', "document.title = '시험'; true")
  await expect.poll(() => inView(BUTTON, badge)).toBe('')
})

test('새 탭보다 위에 있고, 그 사이트의 탭과 메뉴가 열린 동안에는 숨는다', async () => {
  await start()
  await openPanel()
  await shell.evaluate(() => window.hub.openSite('a'))
  await expect.poll(async () => ((await view(BUTTON))?.order ?? -1) > ((await view('/aaa/'))?.order ?? Infinity)).toBe(true)
  expect(await visible(FRAME)).toBe(true)
  await shell.evaluate(() => window.hub.setOverlayOpen(true))
  await expect.poll(() => visible(BUTTON)).toBe(false)
  expect(await visible(FRAME)).toBe(false)
  await shell.evaluate(() => window.hub.setOverlayOpen(false))
  await expect.poll(() => visible(FRAME)).toBe(true)
  await press('#tab', FRAME)
  await expect.poll(async () => (await state()).tabs.map((tab) => tab.siteId)).toContain('chat')
  await expect.poll(() => visible(BUTTON)).toBe(false)
  await shell.evaluate(() => window.hub.activateTab(null))
  await expect.poll(() => visible(BUTTON)).toBe(true)
  expect(await visible(FRAME)).toBe(false)
})

test('저장한 계정이 하나면 창에서도 자동 입력하고, 밖의 링크는 탭에서 연다', async () => {
  await start(null)
  await shell.evaluate(async (site) => {
    await window.hub.saveAccount({ siteId: site, label: 'u', username: 'userA', password: 'pw-1' })
    await window.hub.setChatSite(site)
  }, 'chat')
  await expect.poll(() => inView(chatUrl(), "document.querySelector('[name=id]').value")).toBe('userA')

  const link = `${outside.url}/elsewhere/`
  await inView(chatUrl(), `window.open('${link}', '_blank'); true`)
  await expect.poll(async () => (await state()).tabs.map((tab) => tab.url)).toEqual([link])
})

test('고른 사이트를 지우면 버튼과 채팅 화면이 사라진다', async () => {
  await start()
  await expect.poll(() => visible(BUTTON)).toBe(true)
  await shell.evaluate(() => window.hub.deleteSite('chat'))
  await expect.poll(() => view(BUTTON)).toBeNull()
  expect(await view('/bbb/')).toBeNull()
  expect((await state()).chatSiteId).toBeNull()
})

test('채팅 화면이 스스로 닫히면 다시 열 때 새로 만든다', async () => {
  await start()
  await openPanel()
  await expect.poll(() => inView(chatUrl(), 'document.forms.length > 0')).toBe(true)
  await inView(chatUrl(), "document.title = '읽지 않은 메시지 2개 - 시험'; true")
  await expect(shell.locator('.sidebar .unread')).toHaveText('2')
  await inView(chatUrl(), 'setTimeout(() => window.close(), 0); true')
  await expect(shell.locator('.sidebar .unread')).toHaveCount(0)
  const label = "document.querySelector('#fab').ariaLabel"
  await expect.poll(() => inView(BUTTON, label)).toBe('chat 열기, 연결 안 됨')
  await press('#fab')
  await expect.poll(() => visible('/bbb/')).toBe(true)
  await shell.evaluate(() => window.hub.deleteSite('chat'))
  await expect.poll(() => view(BUTTON)).toBeNull()
})

test('뒤에서 열지 못하면 버튼에 알린다', async () => {
  const gone = await startFixture(0)
  await gone.close()
  const chat = { ...savedSite('chat', '/bbb/login', 1), url: `${gone.url}/bbb/login` }
  await writeFile(join(userData, 'sites.json'), JSON.stringify([savedSite('a', '/aaa/', 0), chat]))
  await start()
  const badge = "document.querySelector('.badge').textContent"
  await expect.poll(() => inView(BUTTON, badge)).toBe('!')
})
