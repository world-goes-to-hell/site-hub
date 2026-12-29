import type { Input, WebContents } from 'electron'

import type { ShortcutName } from '../shared/ipc-shell'
import type { PageCommand } from './views/page-commands'

/** main이 하는 탭과 창의 동작. */
type MainShortcut = 'reopen-tab' | 'move-tab-left' | 'move-tab-right' | 'close-window' | 'fullscreen'
export type Shortcut = ShortcutName | PageCommand | MainShortcut

const PAGE_COMMANDS: ReadonlySet<Shortcut> = new Set<PageCommand>([
  'reload',
  'hard-reload',
  'zoom-in',
  'zoom-out',
  'zoom-reset',
  'devtools',
  'back',
  'forward',
  'stop',
  'print',
  'save',
  'view-source'
])

/** 탭, 팝업, 빠른 채팅의 화면에서 똑같이 할 수 있는 동작이다. */
export const isPageCommand = (shortcut: Shortcut): shortcut is PageCommand =>
  PAGE_COMMANDS.has(shortcut)

type Keys = Readonly<Record<string, Shortcut>>

const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8] as const

const tabNumbers: Keys = Object.fromEntries(
  DIGITS.flatMap((number) => [
    [`Control+Digit${number}`, `tab-${number}` as const],
    [`Control+Numpad${number}`, `tab-${number}` as const]
  ])
)

/** 페이지에 키를 주지 않고 바로 하는 단축키. 키는 Control, Alt, Shift, code의 순서로 적는다. */
const BEFORE_PAGE: Keys = {
  'Control+KeyK': 'search',
  'Control+KeyF': 'find',
  'Control+KeyT': 'new-tab',
  'Control+KeyW': 'close-tab',
  'Control+F4': 'close-tab',
  'Control+Shift+KeyT': 'reopen-tab',
  'Control+Shift+KeyW': 'close-window',
  'Control+Tab': 'next-tab',
  'Control+Shift+Tab': 'previous-tab',
  'Control+PageDown': 'next-tab',
  'Control+PageUp': 'previous-tab',
  'Control+Shift+PageUp': 'move-tab-left',
  'Control+Shift+PageDown': 'move-tab-right',
  F5: 'reload',
  'Control+KeyR': 'reload',
  // 저장해 둔 파일(캐시)을 쓰지 않는 새로고침이다.
  'Control+Shift+KeyR': 'hard-reload',
  'Control+F5': 'hard-reload',
  'Shift+F5': 'hard-reload',
  F6: 'focus-address',
  F11: 'fullscreen',
  F12: 'devtools',
  'Control+Shift+KeyI': 'devtools',
  'Control+Shift+KeyJ': 'devtools',
  'Control+Shift+KeyS': 'capture',
  'Control+Equal': 'zoom-in',
  // '+'는 Shift를 눌러야 나온다.
  'Control+Shift+Equal': 'zoom-in',
  'Control+NumpadAdd': 'zoom-in',
  'Control+Minus': 'zoom-out',
  'Control+NumpadSubtract': 'zoom-out',
  'Control+Digit0': 'zoom-reset',
  'Control+Numpad0': 'zoom-reset'
}

/** 페이지가 자기 동작으로 쓰지 않았을 때만 하는 단축키. 메일 작성 화면의 저장 같은 것을 빼앗지 않는다. */
const AFTER_PAGE: Keys = {
  ...tabNumbers,
  'Control+Digit9': 'last-tab',
  'Control+Numpad9': 'last-tab',
  'Control+KeyL': 'focus-address',
  'Alt+KeyD': 'focus-address',
  'Control+KeyE': 'search',
  'Control+Shift+KeyA': 'search',
  'Alt+ArrowLeft': 'back',
  'Alt+ArrowRight': 'forward',
  'Alt+Home': 'home',
  Escape: 'stop',
  F3: 'find-next',
  'Shift+F3': 'find-previous',
  'Control+KeyG': 'find-next',
  'Control+Shift+KeyG': 'find-previous',
  'Control+KeyP': 'print',
  'Control+KeyS': 'save',
  'Control+KeyU': 'view-source',
  'Control+KeyJ': 'downloads',
  'Control+KeyD': 'bookmark',
  'Control+Shift+KeyB': 'toggle-sidebar'
}

interface Pressed {
  readonly code: string
  readonly control: boolean
  readonly alt: boolean
  readonly shift: boolean
}

/** 한글 입력 상태에서는 key가 달라지므로 code로 판정한다. */
function comboOf({ code, control, alt, shift }: Pressed): string {
  return [control && 'Control', alt && 'Alt', shift && 'Shift', code].filter(Boolean).join('+')
}

const find = (keys: Keys, combo: string): Shortcut | null =>
  Object.hasOwn(keys, combo) ? keys[combo] : null

export function shortcutFor(input: Input): Shortcut | null {
  if (input.type !== 'keyDown' || input.meta) return null
  const combo = comboOf(input)
  return find(BEFORE_PAGE, combo) ?? find(AFTER_PAGE, combo)
}

/** 키를 누르고 있는 동안 탭이 잇달아 닫히거나 창이 잇달아 뜨지 않게 한다. */
const ONCE: ReadonlySet<Shortcut> = new Set<Shortcut>([
  'new-tab',
  'close-tab',
  'close-window',
  'fullscreen',
  'devtools',
  'print',
  'save',
  'view-source',
  'downloads',
  'bookmark',
  'toggle-sidebar'
])

/** 페이지가 쓰지 않은 키를 알려 오는 화면과 그 화면의 동작. */
const reporting = new WeakMap<WebContents, (shortcut: Shortcut) => void>()

function dispatch(shortcut: Shortcut, repeated: boolean, run: (shortcut: Shortcut) => void): void {
  if (repeated && ONCE.has(shortcut)) return
  // 탭을 닫는 동작은 그 화면의 입력 처리 중에 하지 않는다.
  setImmediate(() => run(shortcut))
}

export interface ShortcutBinding {
  /** 쓰지 않은 키를 preload가 알려 주는 사이트 화면이다. */
  readonly pageKeys?: boolean
  /** 이 화면이 하는 동작인지 본다. 하지 않는 키는 페이지에 둔다. */
  handles?(shortcut: Shortcut): boolean
}

/** 앱 화면과 사이트 화면에 건다. 가로챈 키는 페이지에 전달하지 않는다. */
export function bindShortcuts(
  contents: WebContents,
  run: (shortcut: Shortcut) => void,
  { pageKeys = false, handles = () => true }: ShortcutBinding = {}
): void {
  if (pageKeys) reporting.set(contents, run)
  contents.on('before-input-event', (event, input) => {
    const shortcut = shortcutFor(input)
    if (!shortcut || !handles(shortcut)) return
    // 사이트 화면에서는 preload가 알려 줄 때까지 기다리고, 앱 화면의 Esc는 창과 찾기 띠가 쓴다.
    const leftToPage = pageKeys ? find(BEFORE_PAGE, comboOf(input)) === null : shortcut === 'stop'
    if (leftToPage) return
    event.preventDefault()
    dispatch(shortcut, input.isAutoRepeat, run)
  })
}

function isPressed(value: unknown): value is Pressed & { readonly repeat: boolean } {
  if (typeof value !== 'object' || value === null) return false
  const key = value as Record<string, unknown>
  const flags = ['control', 'alt', 'shift', 'repeat']
  return typeof key.code === 'string' && flags.every((name) => typeof key[name] === 'boolean')
}

/** 사이트 화면이 알려 온 키. 페이지보다 먼저 가로채는 키는 여기에서 하지 않는다. */
export function runPageKey(contents: WebContents, key: unknown): void {
  const run = reporting.get(contents)
  if (!run || !isPressed(key)) return
  const shortcut = find(AFTER_PAGE, comboOf(key))
  if (shortcut) dispatch(shortcut, key.repeat, run)
}
