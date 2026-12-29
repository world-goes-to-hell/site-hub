// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { PageKey } from '../../shared/ipc-site'
import { watchPageKeys } from './page-keys'
import { isByUser } from './user-input'

// jsdom에서는 사용자가 직접 한 입력을 만들 수 없다.
vi.mock('./user-input', () => ({ isByUser: vi.fn() }))

const send = vi.fn<(key: PageKey) => void>()

function press(code: string, init: KeyboardEventInit = {}): void {
  const event = new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true, ...init })
  document.body.dispatchEvent(event)
  vi.runAllTimers()
}

beforeAll(() => {
  vi.useFakeTimers()
  watchPageKeys(window, send)
})
afterAll(() => vi.useRealTimers())
beforeEach(() => {
  send.mockClear()
  vi.mocked(isByUser).mockReturnValue(true)
})

describe('watchPageKeys', () => {
  test('페이지가 쓰지 않은 단축키를 알린다', () => {
    press('KeyS', { ctrlKey: true })
    press('ArrowLeft', { altKey: true })
    press('Escape')
    press('F3', { shiftKey: true, repeat: true })
    expect(send.mock.calls.map(([key]) => key)).toEqual([
      { code: 'KeyS', control: true, alt: false, shift: false, repeat: false },
      { code: 'ArrowLeft', control: false, alt: true, shift: false, repeat: false },
      { code: 'Escape', control: false, alt: false, shift: false, repeat: false },
      { code: 'F3', control: false, alt: false, shift: true, repeat: true }
    ])
  })

  test('입력하는 글자는 알리지 않는다', () => {
    press('KeyA')
    press('Digit1', { shiftKey: true })
    press('Enter')
    press('KeyS', { metaKey: true, ctrlKey: true })
    press('Escape', { isComposing: true })
    expect(send).not.toHaveBeenCalled()
  })

  test('페이지가 자기 동작으로 쓴 키는 알리지 않는다', () => {
    const use = (event: Event): void => event.preventDefault()
    document.addEventListener('keydown', use)
    press('KeyS', { ctrlKey: true })
    document.removeEventListener('keydown', use)
    expect(send).not.toHaveBeenCalled()
  })

  test('글을 꾸미는 칸의 Ctrl+U는 밑줄이므로 알리지 않는다', () => {
    const editor = document.createElement('div')
    // jsdom에는 isContentEditable이 없다.
    Object.defineProperty(editor, 'isContentEditable', { value: true })
    document.body.append(editor)
    const event = new KeyboardEvent('keydown', { code: 'KeyU', ctrlKey: true, bubbles: true })
    editor.dispatchEvent(event)
    press('KeyS', { ctrlKey: true })
    editor.remove()
    expect(send.mock.calls.map(([key]) => key.code)).toEqual(['KeyS'])
  })

  test('글을 꾸미는 칸이 아니면 Ctrl+U를 알린다', () => {
    press('KeyU', { ctrlKey: true })
    expect(send).toHaveBeenCalledTimes(1)
  })

  test('페이지가 만든 키 입력은 알리지 않는다', () => {
    vi.mocked(isByUser).mockReturnValue(false)
    press('KeyS', { ctrlKey: true })
    expect(send).not.toHaveBeenCalled()
  })
})
