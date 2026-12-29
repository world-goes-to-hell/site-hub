import { screen, type BaseWindow } from 'electron'
import type { ContentBounds } from '../../shared/ipc-shell'
import type { Site } from '../../shared/types'
import type { SiteContents } from '../autofill/controller'
import type { Shortcut } from '../shortcuts'
import {
  frameView,
  isWindowShortcut,
  popupWindowOf,
  runWindowKey,
  showWindowTitle,
  type PopupWindow,
  type WindowKeys
} from './popup-window'
import type { TabKeys } from './popups'
import type { Tab } from './tab-state'

/** 마우스가 창의 제목 표시줄을 잡고 있는 자리. */
const GRAB = { x: 110, y: 14 }
/** 최대화한 앱 창에서 떼어 내도 화면을 다 덮지 않게 한다. */
const LARGEST = { width: 1280, height: 860 }
const SMALLEST = { width: 480, height: 360 }

const between = (value: number, least: number, most: number): number =>
  Math.min(Math.max(value, least), most)

function grabbed(): { readonly x: number; readonly y: number } {
  const cursor = screen.getCursorScreenPoint()
  return { x: Math.round(cursor.x - GRAB.x), y: Math.round(cursor.y - GRAB.y) }
}

/** 탭 줄에서 떼어 낸 탭의 창. */
export class TabWindows {
  private frames: ReadonlyMap<string, { readonly tab: Tab; readonly frame: PopupWindow }> = new Map()

  constructor(private readonly sites: () => readonly Site[]) {}

  /** 탭의 화면을 마우스가 잡은 새 창에 담는다. 입력은 옮기지 않는다. */
  open(tab: Tab, { width, height }: ContentBounds, onClose: () => void): BaseWindow {
    const { id, view } = tab
    const frame = frameView(
      view,
      {
        ...grabbed(),
        width: between(width, SMALLEST.width, LARGEST.width),
        height: between(height, SMALLEST.height, LARGEST.height),
        useContentSize: true,
        show: false
      },
      onClose
    )
    this.frames = new Map([...this.frames, [id, { tab, frame }]])
    this.showTitle(id)
    const contents = view.webContents
    const onTitle = (_event: Electron.Event, title: string): void => this.showTitle(id, title)
    const onNavigate = (): void => this.showTitle(id)
    contents.on('page-title-updated', onTitle)
    contents.on('did-navigate', onNavigate)
    frame.window.once('closed', () => {
      contents.removeListener('page-title-updated', onTitle)
      contents.removeListener('did-navigate', onNavigate)
    })
    view.setVisible(true)
    frame.window.showInactive()
    return frame.window
  }

  windowOf(id: string): BaseWindow | null {
    return this.frames.get(id)?.frame.window ?? null
  }

  /** 탭 줄에 있는 동안에는 앱의 단축키를, 떼어 낸 동안에는 그 창의 단축키를 받는다. */
  keysFor(id: string, inTab: (shortcut: Shortcut) => void, actions: Omit<WindowKeys, 'window'>): TabKeys {
    return {
      run: (shortcut) => {
        const window = this.windowOf(id)
        if (window) runWindowKey(shortcut, { ...actions, window })
        else inTab(shortcut)
      },
      handles: (shortcut) => this.windowOf(id) === null || isWindowShortcut(shortcut)
    }
  }

  follow(id: string): void {
    const window = this.windowOf(id)
    const { x, y } = grabbed()
    if (window && !window.isDestroyed()) window.setPosition(x, y)
  }

  focus(id: string): void {
    const window = this.windowOf(id)
    if (!window || window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.focus()
  }

  hasFocus(): boolean {
    return [...this.frames.values()].some(
      ({ frame: { window } }) => !window.isDestroyed() && window.isFocused()
    )
  }

  isFocused(contents: SiteContents): boolean {
    const found = [...this.frames.values()].find(({ frame }) => frame.view.webContents === contents)
    return found !== undefined && popupWindowOf(found.frame.view.webContents)?.isFocused() === true
  }

  /** 화면을 떼고 빈 창을 돌려준다. 돌려받은 쪽이 없앤다. */
  take(id: string): PopupWindow | null {
    const found = this.frames.get(id)
    if (!found) return null
    this.frames = new Map([...this.frames].filter(([other]) => other !== id))
    found.frame.release()
    return found.frame
  }

  refreshTitles(): void {
    ;[...this.frames.keys()].forEach((id) => this.showTitle(id))
  }

  private showTitle(id: string, title?: string): void {
    const found = this.frames.get(id)
    if (!found || found.tab.view.webContents.isDestroyed()) return
    const { tab, frame } = found
    showWindowTitle(frame.window, tab.view.webContents, tab.siteId, this.sites(), title)
  }
}
