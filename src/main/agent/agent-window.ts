import { join } from 'node:path'
import { app, BaseWindow, WebContentsView, type WebPreferences } from 'electron'
import { AGENT_BAR_HEIGHT, AGENT_CHANNEL, type AgentBarState } from '../../shared/ipc-agent'
import type { Size } from './page-shot'

const VIEW: Size = { width: 1280, height: 800 }

export interface AgentWindowHooks {
  onStop(): void
  onResume(): void
  onAllow(blocked: unknown): void
  /** 사용자가 X로 닫는다. 창은 부른 쪽이 없앤다. */
  onClose(): void
}

export interface AgentWindow {
  readonly window: BaseWindow
  readonly view: WebContentsView
  /** 사이트 화면의 크기(CSS 화소). */
  size(): Size
  show(state: AgentBarState): void
  destroy(): void
}

function createBar(hooks: AgentWindowHooks, onReady: () => void): WebContentsView {
  const bar = new WebContentsView({
    webPreferences: {
      preload: join(__dirname, '../preload/agent.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  const { webContents } = bar
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  webContents.on('will-navigate', (event) => event.preventDefault())
  // 이 띠가 보낸 것만 받는다.
  webContents.ipc.on(AGENT_CHANNEL.ready, onReady)
  webContents.ipc.on(AGENT_CHANNEL.stop, () => hooks.onStop())
  webContents.ipc.on(AGENT_CHANNEL.resume, () => hooks.onResume())
  webContents.ipc.on(AGENT_CHANNEL.allow, (_event, blocked: unknown) => hooks.onAllow(blocked))
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const loading =
    !app.isPackaged && devUrl
      ? webContents.loadURL(`${devUrl}/agent.html`)
      : webContents.loadFile(join(__dirname, '../renderer/agent.html'))
  loading.catch(() => undefined)
  return bar
}

/** 사이트 화면과 위쪽 띠를 담은 창. 사용자가 쓰던 창의 포커스를 가져가지 않는다. */
export function createAgentWindow(
  title: string,
  webPreferences: WebPreferences,
  hooks: AgentWindowHooks
): AgentWindow {
  const window = new BaseWindow({
    title,
    width: VIEW.width,
    height: VIEW.height + AGENT_BAR_HEIGHT,
    useContentSize: true,
    show: false
  })
  let state: AgentBarState | null = null
  let isReady = false
  const render = (): void => {
    if (state && isReady && !bar.webContents.isDestroyed()) {
      bar.webContents.send(AGENT_CHANNEL.state, state)
    }
  }
  const bar = createBar(hooks, () => {
    isReady = true
    render()
  })
  const view = new WebContentsView({ webPreferences: { ...webPreferences, backgroundThrottling: false } })
  const fit = (): void => {
    const { width, height } = window.getContentBounds()
    bar.setBounds({ x: 0, y: 0, width, height: AGENT_BAR_HEIGHT })
    view.setBounds({
      x: 0,
      y: AGENT_BAR_HEIGHT,
      width,
      height: Math.max(0, height - AGENT_BAR_HEIGHT)
    })
  }
  window.setMenu(null)
  window.contentView.addChildView(view)
  window.contentView.addChildView(bar)
  fit()
  window.on('resize', fit)
  window.on('close', (event) => {
    event.preventDefault()
    hooks.onClose()
  })
  window.showInactive()
  return {
    window,
    view,
    size: () => {
      const { width, height } = view.getBounds()
      return { width, height }
    },
    show: (next) => {
      state = next
      render()
    },
    destroy: () => {
      ;[view, bar].forEach(({ webContents }) => {
        if (!webContents.isDestroyed()) webContents.close()
      })
      if (!window.isDestroyed()) window.destroy()
    }
  }
}
