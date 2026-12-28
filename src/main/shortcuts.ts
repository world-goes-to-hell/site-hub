import type { Input, WebContents } from 'electron'

import type { PageCommand } from './views/page-commands'

/** 탭과 앱 화면에만 있는 동작. 팝업과 빠른 채팅에서는 하지 않는다. */
type ShellShortcut = 'search' | 'close-tab' | 'reopen-tab' | 'find' | 'capture'
export type Shortcut = ShellShortcut | PageCommand

const SHELL_ONLY: ReadonlySet<Shortcut> = new Set<ShellShortcut>([
  'search',
  'close-tab',
  'reopen-tab',
  'find',
  'capture'
])

export const isPageCommand = (shortcut: Shortcut): shortcut is PageCommand =>
  !SHELL_ONLY.has(shortcut)

const WITH_CONTROL: Readonly<Record<string, Shortcut>> = {
  KeyK: 'search',
  KeyW: 'close-tab',
  KeyR: 'reload',
  KeyF: 'find',
  Equal: 'zoom-in',
  NumpadAdd: 'zoom-in',
  Minus: 'zoom-out',
  NumpadSubtract: 'zoom-out',
  Digit0: 'zoom-reset',
  Numpad0: 'zoom-reset'
}

const WITH_CONTROL_SHIFT: Readonly<Record<string, Shortcut>> = {
  // 저장해 둔 파일(캐시)을 쓰지 않는 새로고침이다.
  KeyR: 'hard-reload',
  KeyI: 'devtools',
  KeyT: 'reopen-tab',
  KeyS: 'capture',
  // '+'는 Shift를 눌러야 나온다.
  Equal: 'zoom-in'
}

const ALONE: Readonly<Record<string, Shortcut>> = { F5: 'reload', F12: 'devtools' }

/** 한글 입력 상태에서는 key가 달라지므로 code로 판정한다. */
export function shortcutFor(input: Input): Shortcut | null {
  if (input.type !== 'keyDown' || input.alt || input.meta) return null
  if (input.shift) return input.control ? (WITH_CONTROL_SHIFT[input.code] ?? null) : null
  return (input.control ? WITH_CONTROL : ALONE)[input.code] ?? null
}

const ONCE: ReadonlySet<Shortcut> = new Set(['close-tab', 'devtools'])

/** 앱 화면과 사이트 화면에 똑같이 건다. 가로챈 키는 페이지에 전달하지 않는다. */
export function bindShortcuts(contents: WebContents, run: (shortcut: Shortcut) => void): void {
  contents.on('before-input-event', (event, input) => {
    const shortcut = shortcutFor(input)
    if (!shortcut) return
    event.preventDefault()
    // 키를 누르고 있는 동안 탭이 잇달아 닫히거나 개발자 도구가 깜박이지 않게 한다.
    if (ONCE.has(shortcut) && input.isAutoRepeat) return
    // 탭을 닫는 동작은 그 화면의 입력 처리 중에 하지 않는다.
    setImmediate(() => run(shortcut))
  })
}
