import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, screen, type WebContents } from 'electron'
import { TOAST_CHANNEL, TOAST_SIZE, type ToastState } from '../../shared/ipc-toast'

export interface ToastWindowDeps {
  onOpen(id: unknown): void
  onClose(id: unknown, stamp: unknown): void
}

export interface ToastWindow {
  show(state: ToastState): void
  destroy(): void
}

const EMPTY: ToastState = { cards: [], seconds: 0, sound: false }

/** 작업 표시줄을 뺀 화면의 오른쪽 아래. */
function boundsFor(count: number): Electron.Rectangle {
  const { workArea } = screen.getPrimaryDisplay()
  const { margin, gap } = TOAST_SIZE
  const width = TOAST_SIZE.width + margin * 2
  const height = count * (TOAST_SIZE.height + gap) - gap + margin * 2
  return {
    x: workArea.x + workArea.width - width,
    y: workArea.y + workArea.height - height,
    width,
    height
  }
}

/** 입력하던 창의 포커스를 가져가지 않는다. */
function create(): BrowserWindow {
  const window = new BrowserWindow({
    title: 'Site.Hub 알림',
    ...boundsFor(1),
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/toast.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      // 누르지 않아도 알림음이 울려야 한다.
      autoplayPolicy: 'no-user-gesture-required'
    }
  })
  window.setAlwaysOnTop(true, 'pop-up-menu')
  const { webContents } = window
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-navigate', (event) => event.preventDefault())
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const loading =
    !app.isPackaged && devUrl
      ? window.loadURL(`${devUrl}/toast.html`)
      : window.loadFile(join(__dirname, '../renderer/toast.html'))
  loading.catch(() => undefined)
  return window
}

/**
 * 알릴 때 만들고, 카드가 없어지면 닫는다. 숨겼다가 다시 쓰면 누르고 숨길 때의 마우스 상태가 남아,
 * 다음 알림이 저절로 사라지지 않는다.
 */
export function createToastWindow({ onOpen, onClose }: ToastWindowDeps): ToastWindow {
  let window: BrowserWindow | null = null
  let ready = false
  let state = EMPTY

  const isOurs = (sender: WebContents): boolean =>
    window !== null && !window.isDestroyed() && window.webContents === sender
  const render = (): void => {
    if (!window || window.isDestroyed() || !ready) return
    const { cards } = state
    window.setBounds(boundsFor(cards.length))
    window.webContents.send(TOAST_CHANNEL.state, state)
    // 화면을 다시 불러와도 지난 소리를 되풀이하지 않는다.
    state = { ...state, sound: false }
    if (!window.isVisible()) window.showInactive()
  }
  const close = (): void => {
    if (window && !window.isDestroyed()) window.destroy()
    window = null
    ready = false
  }
  ipcMain.on(TOAST_CHANNEL.ready, ({ sender }) => {
    if (!isOurs(sender)) return
    ready = true
    render()
  })
  ipcMain.on(TOAST_CHANNEL.open, ({ sender }, id: unknown) => isOurs(sender) && onOpen(id))
  ipcMain.on(
    TOAST_CHANNEL.close,
    ({ sender }, id: unknown, stamp: unknown) => isOurs(sender) && onClose(id, stamp)
  )
  return {
    show(next) {
      state = next
      if (next.cards.length === 0) return close()
      if (!window || window.isDestroyed()) {
        ready = false
        window = create()
      }
      render()
    },
    destroy: close
  }
}
