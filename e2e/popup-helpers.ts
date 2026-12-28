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

/** 앱 창을 뺀 나머지 창. */
export const popups = (app: ElectronApplication): Promise<PopupWindow[]> =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      // 닫히는 중인 창은 화면이 먼저 없어진다.
      .filter((window) => !window.isDestroyed() && !window.webContents?.isDestroyed())
      .filter(({ webContents }) => !webContents.getURL().endsWith('/renderer/index.html'))
      .map((window) => ({ title: window.getTitle(), url: window.webContents.getURL() }))
  )
