import {
  BaseWindow,
  WebContentsView,
  type BaseWindowConstructorOptions,
  type BrowserWindowConstructorOptions,
  type WebContents
} from 'electron'
import type { Site } from '../../shared/types'
import { screenEnv } from '../../shared/url-match'
import { isPageCommand, type Shortcut } from '../shortcuts'
import { askToClose } from './closing'
import type { PageCommand } from './page-commands'
import { webUrlOf } from './site-contents'

const PROD_PREFIX = '[운영] '
const WINDOW_SHORTCUTS: ReadonlySet<Shortcut> = new Set<Shortcut>([
  'search',
  'close-tab',
  'close-window',
  'fullscreen'
])

/** 앱 창 밖의 창에서 쓰는 단축키. 찾기 띠나 탭을 놓을 자리가 없어 나머지는 페이지에 넘긴다. */
export const isWindowShortcut = (shortcut: Shortcut): boolean =>
  WINDOW_SHORTCUTS.has(shortcut) || isPageCommand(shortcut)

export interface WindowKeys {
  readonly window: BaseWindow
  search(): void
  close(): void
  page(command: PageCommand): void
}

export function runWindowKey(shortcut: Shortcut, { window, search, close, page }: WindowKeys): void {
  if (window.isDestroyed()) return
  if (shortcut === 'search') search()
  else if (shortcut === 'close-tab' || shortcut === 'close-window') close()
  else if (shortcut === 'fullscreen') window.setFullScreen(!window.isFullScreen())
  else if (isPageCommand(shortcut)) page(shortcut)
}

/** 앱 창 밖의 창에는 주소창과 경고 띠가 없으므로 창 제목으로 운영임을 알린다. */
export function showWindowTitle(
  window: BaseWindow,
  contents: WebContents,
  siteId: string | null,
  sites: readonly Site[],
  title = contents.getTitle()
): void {
  if (window.isDestroyed()) return
  const next = screenEnv(webUrlOf(contents), siteId, sites) === 'prod' ? `${PROD_PREFIX}${title}` : title
  if (window.getTitle() !== next) window.setTitle(next)
}

/**
 * 화면을 떼어 탭으로 옮길 수 있는 창. BrowserWindow가 만든 화면은 창과 함께 사라져 떼어 낼 수 없으므로,
 * 창과 화면을 따로 만들고 BrowserWindow가 해 주던 것(크기 맞추기, 닫기 전에 묻기)을 여기에서 한다.
 */
export interface PopupWindow {
  readonly window: BaseWindow
  readonly view: WebContentsView
  /** 나가도 되는지 물으며 닫는다. 머무르기를 고르면 false다. */
  close(): Promise<boolean>
  /** 페이지가 나가기를 막아도 닫는다. */
  destroy(): void
  /** 화면을 창에서 뗀다. 그 뒤에는 창을 없애도 화면이 남는다. */
  release(): void
}

/** window.open으로 만든 화면은 Electron이 webContents로 넘긴다. 형식 정의에는 없다. */
export type PopupWindowOptions = BrowserWindowConstructorOptions & {
  readonly webContents?: WebContents
}

const windows = new WeakMap<WebContents, BaseWindow>()

/** 화면이 새 창에 있으면 그 창. 탭으로 옮겼거나 처음부터 탭이면 null이다. */
export function popupWindowOf(contents: WebContents): BaseWindow | null {
  return windows.get(contents) ?? null
}

export function openPopupWindow(options: PopupWindowOptions): PopupWindow {
  const { webContents, webPreferences, ...frame } = options
  const view = new WebContentsView({ ...(webContents ? { webContents } : {}), webPreferences })
  return frameView(view, frame)
}

/** 화면을 새 창에 담는다. onClose가 있으면 사용자가 창을 닫을 때 대신 부른다. */
export function frameView(
  view: WebContentsView,
  frame: BaseWindowConstructorOptions,
  onClose?: () => void
): PopupWindow {
  const contents = view.webContents
  const window = new BaseWindow(frame)
  let released = false
  let closing: Promise<boolean> | null = null

  const destroy = (): void => {
    if (!released && !contents.isDestroyed()) contents.close()
    if (!window.isDestroyed()) window.destroy()
  }
  const close = (): Promise<boolean> => {
    closing ??= askToClose(contents, {
      close: () => contents.close({ waitForBeforeUnload: true }),
      force: destroy
    }).finally(() => {
      closing = null
    })
    return closing
  }
  const fit = (): void => {
    if (released || window.isDestroyed()) return
    const { width, height } = window.getContentBounds()
    view.setBounds({ x: 0, y: 0, width, height })
  }
  const focus = (): void => {
    if (!released && !contents.isDestroyed()) contents.focus()
  }

  window.contentView.addChildView(view)
  windows.set(contents, window)
  window.setMenu(null)
  fit()
  // 끌어 내는 중인 창은 보이지 않게 만들고, 놓을 때 입력을 옮긴다.
  if (window.isVisible()) focus()
  window.on('resize', fit)
  window.on('focus', focus)
  window.on('close', (event) => {
    if (released || contents.isDestroyed()) return
    event.preventDefault()
    if (onClose) onClose()
    else void close()
  })
  window.once('closed', destroy)
  // 페이지가 부른 resizeTo와 moveTo.
  const place = (_event: Electron.Event, bounds: Electron.Rectangle): void => {
    if (!window.isDestroyed()) window.setBounds(bounds)
  }
  contents.once('destroyed', destroy)
  contents.on('content-bounds-updated', place)
  return {
    window,
    view,
    close,
    destroy,
    release: () => {
      released = true
      windows.delete(contents)
      contents.removeListener('destroyed', destroy)
      contents.removeListener('content-bounds-updated', place)
      if (!window.isDestroyed()) window.contentView.removeChildView(view)
    }
  }
}
