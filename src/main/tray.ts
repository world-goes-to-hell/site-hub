import { join } from 'node:path'
import { app, Menu, Tray } from 'electron'

export interface TrayDeps {
  isWanted(): boolean
  isMuted(): boolean
  setMuted(muted: boolean): void
  open(): void
  quit(): void
}

export interface AppTray {
  /** 설정이 바뀐 뒤에 부른다. */
  sync(): void
  showUnread(unread: Readonly<Record<string, number>>): void
  destroy(): void
}

const NAME = 'Site.Hub'

const iconPath = (): string =>
  app.isPackaged
    ? join(process.resourcesPath, 'icon.ico')
    : join(__dirname, '../../resources/icon.ico')

export function createTray(deps: TrayDeps): AppTray {
  let tray: Tray | null = null
  let tooltip = NAME

  const popUp = (): void => {
    const muted = deps.isMuted()
    const menu = Menu.buildFromTemplate([
      { label: `${NAME} 열기`, click: deps.open },
      { label: '알림 끄기', type: 'checkbox', checked: muted, click: () => deps.setMuted(!muted) },
      { type: 'separator' },
      { label: '종료', click: deps.quit }
    ])
    tray?.popUpContextMenu(menu)
  }
  const destroy = (): void => {
    tray?.destroy()
    tray = null
  }
  return {
    sync() {
      if (!deps.isWanted()) return destroy()
      if (tray) return
      tray = new Tray(iconPath())
      tray.setToolTip(tooltip)
      tray.on('click', deps.open)
      tray.on('right-click', popUp)
    },
    showUnread(unread) {
      const total = Object.values(unread).reduce((sum, count) => sum + count, 0)
      const next = total > 0 ? `${NAME}\n안 읽은 알림 ${total}개` : NAME
      if (next === tooltip) return
      tooltip = next
      tray?.setToolTip(tooltip)
    },
    destroy
  }
}
