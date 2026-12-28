import { join } from 'node:path'
import { _electron as electron, expect, type ElectronApplication } from '@playwright/test'

const APP_ROOT = join(__dirname, '..')

function inheritedEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        // 이 값이 있으면 Electron이 Node로만 실행돼 창이 뜨지 않는다.
        entry[0] !== 'ELECTRON_RUN_AS_NODE' && entry[1] !== undefined
    )
  )
}

/** Windows의 환경 변수 이름은 대소문자를 가리지 않으므로, 표기가 다른 같은 이름을 남기지 않는다. */
function overridden(
  base: Record<string, string>,
  env: Readonly<Record<string, string>>
): Record<string, string> {
  const names = new Set(Object.keys(env).map((name) => name.toUpperCase()))
  const kept = Object.entries(base).filter(([name]) => !names.has(name.toUpperCase()))
  return { ...Object.fromEntries(kept), ...env }
}

// 창을 연달아 띄우면 그래픽 장치 부담과 발열이 커진다.
const LAUNCH_DELAY_MS = Number(process.env['E2E_LAUNCH_DELAY_MS'] ?? 1_500)
const GPU_ARGS = process.env['E2E_USE_GPU'] === '1' ? [] : ['--disable-gpu']

export async function launchApp(
  userDataDir: string,
  extraArgs: readonly string[] = [],
  env: Readonly<Record<string, string>> = {}
): Promise<ElectronApplication> {
  await new Promise((resolve) => setTimeout(resolve, LAUNCH_DELAY_MS))
  return electron.launch({
    // 그대로 두면 Playwright가 화면을 언제나 밝게 고정해, 앱이 정한 밝기를 볼 수 없다.
    colorScheme: null,
    args: [...GPU_ARGS, ...extraArgs, APP_ROOT],
    env: { ...overridden(inheritedEnv(), env), SITE_HUB_USER_DATA: userDataDir }
  })
}

/** 주소가 urlPrefix로 시작하는 화면에 키를 누른다. urlPrefix가 null이면 앱 화면이다. */
export function pressIn(
  app: ElectronApplication,
  urlPrefix: string | null,
  keyCode: string,
  modifiers: readonly ('control' | 'shift' | 'alt')[] = []
): Promise<void> {
  return app.evaluate(
    ({ BrowserWindow, webContents }, target) => {
      const { urlPrefix, keyCode, modifiers } = target
      const found =
        urlPrefix === null
          ? BrowserWindow.getAllWindows()[0].webContents
          : webContents.getAllWebContents().find((c) => c.getURL().startsWith(urlPrefix))
      if (!found) throw new Error(`열린 화면이 없습니다: ${urlPrefix}`)
      found.sendInputEvent({ type: 'keyDown', keyCode, modifiers: [...modifiers] })
      found.sendInputEvent({ type: 'keyUp', keyCode, modifiers: [...modifiers] })
    },
    { urlPrefix, keyCode, modifiers }
  )
}

/** 주소가 urlPrefix로 시작하는 사이트 화면에서 js를 실행한다. 그런 화면이 없으면 실패한다. */
export function inSite<T = unknown>(
  app: ElectronApplication,
  urlPrefix: string,
  js: string
): Promise<T> {
  return app.evaluate(
    ({ webContents }, target) => {
      const found = webContents
        .getAllWebContents()
        .find((contents) => contents.getURL().startsWith(target.urlPrefix))
      if (!found) throw new Error(`열린 화면이 없습니다: ${target.urlPrefix}`)
      return found.executeJavaScript(target.js) as Promise<T>
    },
    { urlPrefix, js }
  )
}

/** 그런 화면이 없거나 이동하는 중이면 null이다. */
export const tryInSite = (app: ElectronApplication, url: string, js: string): Promise<unknown> =>
  inSite(app, url, js).catch(() => null)

/** 칸을 눌러 지우고 한 글자씩 친다. 한글은 입력기가 넣는 것처럼 글자로 넣는다. */
export async function typeInto(
  app: ElectronApplication,
  url: string,
  name: string,
  text: string
): Promise<void> {
  const field = `document.querySelector('[name=${name}]')`
  await clickIn(app, url, `[name=${name}]`)
  await expect.poll(() => tryInSite(app, url, `document.activeElement === ${field}`)).toBe(true)
  await inSite(app, url, `${field}.select()`)
  await app.evaluate(
    async ({ webContents }, { url, text, field }) => {
      const contents = webContents.getAllWebContents().find((c) => c.getURL().startsWith(url))
      if (!contents) throw new Error(`열린 화면이 없습니다: ${url}`)
      const press = (keyCode: string, types: readonly ('keyDown' | 'char' | 'keyUp')[]): void =>
        types.forEach((type) => contents.sendInputEvent({ type, keyCode }))
      // 키 입력과 insertText는 전달 경로가 달라, 앞 글자가 반영되기 전에 넣으면 순서가 꼬인다.
      const reached = async (expected: string): Promise<void> => {
        for (let tries = 0; tries < 200; tries += 1) {
          if ((await contents.executeJavaScript(`${field}.value`)) === expected) return
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
      }
      press('Backspace', ['keyDown', 'keyUp'])
      let typed = ''
      for (const char of text) {
        if (char < '\x7f') press(char, ['keyDown', 'char', 'keyUp'])
        else {
          await reached(typed)
          await contents.insertText(char)
          await reached(typed + char)
        }
        typed += char
      }
    },
    { url, text, field }
  )
  await expect.poll(() => tryInSite(app, url, `${field}.value`)).toBe(text)
}

/** 마우스로 누른 것과 같은 입력을 보낸다. */
export async function clickIn(
  app: ElectronApplication,
  url: string,
  selector: string,
  modifiers: readonly ('control' | 'shift')[] = []
): Promise<void> {
  const point = await inSite<{ x: number; y: number }>(
    app,
    url,
    `(() => { const box = document.querySelector('${selector}').getBoundingClientRect()
      return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } })()`
  )
  await app.evaluate(
    ({ webContents }, { url, point, modifiers }) => {
      const contents = webContents.getAllWebContents().find((c) => c.getURL().startsWith(url))
      for (const type of ['mouseDown', 'mouseUp'] as const) {
        contents?.sendInputEvent({
          type,
          ...point,
          button: 'left',
          clickCount: 1,
          modifiers: [...modifiers]
        })
      }
    },
    { url, point, modifiers }
  )
}
