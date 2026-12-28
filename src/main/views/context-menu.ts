import { clipboard, Menu, type ContextMenuParams, type WebContents } from 'electron'
import { parseWebUrl } from '../../shared/url-match'

export type MenuAction =
  | 'back'
  | 'forward'
  | 'reload'
  | 'open-link'
  | 'copy-link'
  | 'copy-image'
  | 'copy-image-address'
  | 'undo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'select-all'
  | 'inspect'

export interface MenuContext {
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  /** 링크가 열릴 곳. 열 수 없으면 null이다. */
  readonly linkOpens: 'tab' | 'window' | null
}

export interface MenuEntry {
  readonly action: MenuAction
  readonly label: string
  readonly enabled: boolean
}

/** null은 나누는 줄이다. */
type Entries = readonly (MenuEntry | null)[]

const entry = (action: MenuAction, label: string, enabled = true): MenuEntry => ({
  action,
  label,
  enabled
})

function linkEntries({ linkURL }: ContextMenuParams, { linkOpens }: MenuContext): Entries {
  if (!linkURL) return []
  const open = entry('open-link', linkOpens === 'tab' ? '새 탭으로 열기' : '새 창으로 열기')
  return [...(linkOpens ? [open] : []), entry('copy-link', '링크 주소 복사')]
}

function imageEntries({ mediaType, hasImageContents, srcURL }: ContextMenuParams): Entries {
  if (mediaType !== 'image') return []
  return [
    ...(hasImageContents ? [entry('copy-image', '이미지 복사')] : []),
    ...(parseWebUrl(srcURL) ? [entry('copy-image-address', '이미지 주소 복사')] : [])
  ]
}

function textEntries({ isEditable, selectionText, editFlags }: ContextMenuParams): Entries {
  if (!isEditable) return selectionText.trim() ? [entry('copy', '복사')] : []
  return [
    entry('undo', '실행 취소', editFlags.canUndo),
    null,
    entry('cut', '잘라내기', editFlags.canCut),
    entry('copy', '복사', editFlags.canCopy),
    entry('paste', '붙여넣기', editFlags.canPaste),
    entry('select-all', '모두 선택', editFlags.canSelectAll)
  ]
}

/** 누른 자리에 맞는 항목만 보여 준다. 아무것도 없는 곳이면 이동과 새로고침이다. */
export function menuEntries(params: ContextMenuParams, context: MenuContext): Entries {
  const groups = [linkEntries(params, context), imageEntries(params), textEntries(params)].filter(
    (group) => group.length > 0
  )
  const page = [
    entry('back', '뒤로', context.canGoBack),
    entry('forward', '앞으로', context.canGoForward),
    entry('reload', '새로고침')
  ]
  const shown = groups.length > 0 ? groups : [page]
  return [...shown.flatMap((group) => [...group, null]), entry('inspect', '요소 검사')]
}

export interface ContextMenuDeps {
  linkOpens(url: string): MenuContext['linkOpens']
  openLink(url: string): void
  onNotice(notice: string): void
}

function runAction(
  contents: WebContents,
  { linkURL, srcURL, x, y }: ContextMenuParams,
  deps: ContextMenuDeps
): Record<MenuAction, () => void> {
  const copy = (text: string): void => {
    clipboard.writeText(text).catch(() => deps.onNotice('클립보드에 복사하지 못했습니다.'))
  }
  return {
    back: () => contents.navigationHistory.goBack(),
    forward: () => contents.navigationHistory.goForward(),
    reload: () => contents.reload(),
    'open-link': () => deps.openLink(linkURL),
    'copy-link': () => copy(linkURL),
    'copy-image': () => contents.copyImageAt(x, y),
    'copy-image-address': () => copy(srcURL),
    undo: () => contents.undo(),
    cut: () => contents.cut(),
    copy: () => contents.copy(),
    paste: () => contents.paste(),
    'select-all': () => contents.selectAll(),
    inspect: () => {
      // 탭의 화면은 창이 아니라서 옆에 붙일 수 없다.
      if (!contents.isDevToolsOpened()) contents.openDevTools({ mode: 'detach' })
      contents.inspectElement(x, y)
    }
  }
}

function show(contents: WebContents, entries: Entries, run: Record<MenuAction, () => void>): void {
  const template = entries.map((item) =>
    item
      ? {
          label: item.label,
          enabled: item.enabled,
          // 메뉴가 떠 있는 동안 화면이 닫혔을 수 있다.
          click: () => {
            if (!contents.isDestroyed()) run[item.action]()
          }
        }
      : { type: 'separator' as const }
  )
  Menu.buildFromTemplate(template).popup()
}

/** 페이지가 자기 메뉴를 띄우면 context-menu가 오지 않으므로 겹치지 않는다. */
export function bindContextMenu(contents: WebContents, deps: ContextMenuDeps): void {
  contents.on('context-menu', (_event, params) => {
    const { navigationHistory } = contents
    const entries = menuEntries(params, {
      canGoBack: navigationHistory.canGoBack(),
      canGoForward: navigationHistory.canGoForward(),
      linkOpens: params.linkURL ? deps.linkOpens(params.linkURL) : null
    })
    show(contents, entries, runAction(contents, params, deps))
  })
}

/** 앱 화면에서는 주소창 같은 입력칸에만 편집 메뉴를 띄운다. */
export function bindEditMenu(contents: WebContents): void {
  const none = { linkOpens: () => null, openLink: () => undefined, onNotice: () => undefined }
  contents.on('context-menu', (_event, params) => {
    if (params.isEditable) show(contents, textEntries(params), runAction(contents, params, none))
  })
}
