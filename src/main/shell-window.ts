import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'
import { TAB_BAR_HEIGHT } from '../shared/tab-bar'
import { followTheme, titleBarColors } from './theme'

/** 앱 창에 다른 페이지가 들어오면 window.hub를 쓸 수 있게 된다. 화면을 불러오기 전에 막는다. */
function lockNavigation(window: BrowserWindow): void {
  const { webContents } = window
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-navigate', (details) => {
    // 개발 서버의 새로고침은 같은 주소로 이동한다.
    if (details.url !== webContents.getURL()) details.preventDefault()
  })
  webContents.on('will-redirect', (details) => details.preventDefault())
}

/** 탭 줄이 제목 표시줄을 겸한다. 최소화, 최대화, 닫기 버튼은 Windows가 그 위에 그린다. */
const TITLE_BAR = {
  titleBarStyle: 'hidden',
  titleBarOverlay: { height: TAB_BAR_HEIGHT }
} as const

/** 설치본은 실행 파일의 아이콘이 창에도 쓰인다. 개발 실행에서만 파일을 가리킨다. */
function devIcon(): { icon?: string } {
  return app.isPackaged ? {} : { icon: join(__dirname, '../../resources/icon.ico') }
}

export function createShellWindow(title: string): BrowserWindow {
  const window = new BrowserWindow({
    title,
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    ...devIcon(),
    ...TITLE_BAR,
    titleBarOverlay: { ...TITLE_BAR.titleBarOverlay, ...titleBarColors() },
    backgroundColor: titleBarColors().color,
    webPreferences: {
      preload: join(__dirname, '../preload/shell.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  lockNavigation(window)
  followTheme(window)
  window.once('ready-to-show', () => window.show())
  return window
}

export function loadShellScreen(window: BrowserWindow): Promise<void> {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) return window.loadURL(devUrl)
  return window.loadFile(join(__dirname, '../renderer/index.html'))
}
