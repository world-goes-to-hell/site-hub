import type { ElectronApplication } from '@playwright/test'

export interface PopupWindow {
  readonly title: string
  readonly url: string
}

interface Natives {
  opened: string[]
  asked: { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number }[]
}

/**
 * 기본 브라우저, 메일 프로그램, 확인 창이 실제로 뜨지 않게 바꾼다. 확인 창에는 answer번 단추로 답한다.
 * 바뀐 것을 확인하지 못하면 실패한다.
 */
export async function stubNatives(app: ElectronApplication, answer = 0): Promise<void> {
  const replaced = await app.evaluate(({ shell, dialog }, answer) => {
    const natives: Natives = { opened: [], asked: [] }
    Object.assign(globalThis, { natives })
    const ask = (args: unknown[]): number => {
      natives.asked.push(args.at(-1) as Natives['asked'][number])
      return answer
    }
    const openExternal = async (url: string): Promise<void> => void natives.opened.push(url)
    const showMessageBox = async (...args: unknown[]) => ({
      response: ask(args),
      checkboxChecked: false
    })
    const showMessageBoxSync = (...args: unknown[]): number => ask(args)
    Object.assign(shell, { openExternal })
    Object.assign(dialog, { showMessageBox, showMessageBoxSync })
    return (
      Reflect.get(shell, 'openExternal') === openExternal &&
      Reflect.get(dialog, 'showMessageBox') === showMessageBox &&
      Reflect.get(dialog, 'showMessageBoxSync') === showMessageBoxSync
    )
  }, answer)
  if (!replaced) throw new Error('실제 브라우저나 확인 창이 열릴 수 있어 시험을 멈춥니다.')
}

export const natives = (app: ElectronApplication): Promise<Natives> =>
  app.evaluate(() => (globalThis as unknown as { natives: Natives }).natives)

/** 사이트가 띄운 새 창. */
export const popups = (app: ElectronApplication): Promise<PopupWindow[]> =>
  app.evaluate(({ BaseWindow, BrowserWindow }) =>
    BaseWindow.getAllWindows()
      .filter((window) => !(window instanceof BrowserWindow) && !window.isDestroyed())
      .flatMap((window) => {
        const [view] = window.contentView.children as Electron.WebContentsView[]
        // 닫히는 중인 창은 화면이 먼저 없어진다.
        if (!view?.webContents || view.webContents.isDestroyed()) return []
        return [{ title: window.getTitle(), url: view.webContents.getURL() }]
      })
  )

/** 앱 창 안쪽의 자리를 화면 좌표로 바꿔 마우스가 거기에 있는 것처럼 한다. 실제 마우스는 움직이지 않는다. */
export async function pointAt(app: ElectronApplication, x: number, y: number): Promise<void> {
  const moved = await app.evaluate(
    ({ screen, BrowserWindow }, at) => {
      const main = BrowserWindow.getAllWindows().find((window) => window.isVisible())!
      const { x: left, y: top } = main.getContentBounds()
      const point = { x: left + at.x, y: top + at.y }
      const getCursorScreenPoint = (): Electron.Point => point
      Object.assign(screen, { getCursorScreenPoint })
      return screen.getCursorScreenPoint().x === point.x
    },
    { x, y }
  )
  if (!moved) throw new Error('마우스 자리를 바꾸지 못했습니다.')
}

/** 마지막에 뜬 창의 제목 표시줄을 잡고 움직이거나 놓은 것처럼 한다. 제목 표시줄은 Playwright로 끌 수 없다. */
export const emitDrag = (app: ElectronApplication, event: 'will-move' | 'moved'): Promise<void> =>
  app.evaluate(({ BaseWindow, BrowserWindow }, event) => {
    const window = BaseWindow.getAllWindows()
      .filter((each) => !(each instanceof BrowserWindow))
      .sort((a, b) => a.id - b.id)
      .at(-1)
    if (!window) throw new Error('끌 창이 없습니다.')
    window.emit(event, { preventDefault: () => undefined })
  }, event)

/** 마지막에 뜬 새 창을 탭 줄의 x 자리로 끌어다 놓는다. */
export async function moveToTab(app: ElectronApplication, x = 700): Promise<void> {
  await pointAt(app, 400, 300)
  await emitDrag(app, 'will-move')
  await pointAt(app, x, 20)
  await emitDrag(app, 'will-move')
  await emitDrag(app, 'moved')
}
