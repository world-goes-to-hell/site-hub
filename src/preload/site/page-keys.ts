import type { PageKey } from '../../shared/ipc-site'
import { isByUser } from './user-input'

/** 단축키가 될 수 있는 키만 고른다. 입력하는 글자는 main에 보내지 않는다. */
function isCandidate(event: KeyboardEvent): boolean {
  if (event.metaKey || event.isComposing) return false
  return event.ctrlKey || event.altKey || event.code === 'Escape' || /^F\d+$/.test(event.code)
}

/**
 * 글을 꾸미는 칸의 Ctrl+U는 Chromium이 밑줄로 쓰는데, 이때는 preventDefault가 남지 않는다.
 */
function isUnderline(event: KeyboardEvent): boolean {
  if (event.code !== 'KeyU' || !event.ctrlKey || event.altKey || event.shiftKey) return false
  const target = event.composedPath()[0] as Partial<HTMLElement> | undefined
  return target?.isContentEditable === true || target?.ownerDocument?.designMode === 'on'
}

/** 페이지가 preventDefault하지 않은 단축키를 알린다. */
export function watchPageKeys(target: Window, send: (key: PageKey) => void): void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!isByUser(event) || !isCandidate(event) || isUnderline(event)) return
    const { code, ctrlKey: control, altKey: alt, shiftKey: shift, repeat } = event
    // 페이지의 처리가 모두 끝난 뒤에 본다.
    setTimeout(() => {
      if (!event.defaultPrevented) send({ code, control, alt, shift, repeat })
    })
  }
  // 페이지가 전파를 막아도 보이도록 가장 먼저 받는다.
  target.addEventListener('keydown', onKeyDown, true)
}
