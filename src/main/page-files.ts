import { BrowserWindow, dialog, type WebContents } from 'electron'
import { bindShortcuts, type Shortcut } from './shortcuts'
import { popupWindowOf } from './views/popup-window'

const MAX_NAME = 100
/** Windows가 장치 이름으로 쓰는 것은 확장자를 붙여도 파일로 만들 수 없다. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i

export function suggestedFileName(title: string): string {
  const name = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME)
    .replace(/[. ]+$/, '')
  return `${name && !RESERVED.test(name) ? name : 'page'}.html`
}

/** 저장할 곳을 물어 보고 있는 화면을 저장한다. 고르지 않으면 아무 일도 하지 않는다. */
export async function savePage(contents: WebContents, onNotice: (notice: string) => void): Promise<void> {
  const options = {
    defaultPath: suggestedFileName(contents.getTitle()),
    filters: [{ name: '웹 페이지', extensions: ['html'] }]
  }
  const owner = popupWindowOf(contents) ?? BrowserWindow.getFocusedWindow()
  try {
    const picked = await (owner ? dialog.showSaveDialog(owner, options) : dialog.showSaveDialog(options))
    if (picked.canceled || !picked.filePath || contents.isDestroyed()) return
    await contents.savePage(picked.filePath, 'HTMLComplete')
  } catch {
    onNotice('페이지를 저장하지 못했습니다.')
  }
}

let sourceWindows: ReadonlySet<BrowserWindow> = new Set()

/** 소스 창이 남으면 앱 창을 닫아도 앱이 끝나지 않는다. */
export function closeSourceWindows(): void {
  sourceWindows.forEach((window) => window.destroy())
}

const closes = (shortcut: Shortcut): boolean =>
  shortcut === 'close-tab' || shortcut === 'close-window'

/** 같은 로그인 상태로 소스만 보여 주는 창. 그 안에서는 다른 곳으로 가지 않는다. */
export function showSource(contents: WebContents, url: string, onNotice: (notice: string) => void): void {
  const window = new BrowserWindow({
    width: 1000,
    height: 700,
    autoHideMenuBar: true,
    webPreferences: {
      session: contents.session,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  sourceWindows = new Set([...sourceWindows, window])
  window.once('closed', () => {
    sourceWindows = new Set([...sourceWindows].filter((other) => other !== window))
  })
  bindShortcuts(window.webContents, () => window.close(), { handles: closes })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.loadURL(`view-source:${url}`).catch(() => onNotice('소스를 열지 못했습니다.'))
}
