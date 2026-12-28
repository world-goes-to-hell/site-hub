import { EventEmitter } from 'node:events'
import type { Input, WebContents } from 'electron'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { bindShortcuts, shortcutFor } from './shortcuts'

function press(code: string, overrides: Partial<Input> = {}): Input {
  const released = { control: false, alt: false, shift: false, meta: false }
  return { type: 'keyDown', code, key: '', ...released, ...overrides } as Input
}

const control = (code: string): Input => press(code, { control: true })

describe('shortcutFor', () => {
  test('Ctrl+K는 검색, Ctrl+W는 탭 닫기, Ctrl+R과 F5는 새로고침이다', () => {
    expect(shortcutFor(control('KeyK'))).toBe('search')
    expect(shortcutFor(control('KeyW'))).toBe('close-tab')
    expect(shortcutFor(control('KeyR'))).toBe('reload')
    expect(shortcutFor(press('F5'))).toBe('reload')
  })

  test('Ctrl+Shift+R은 캐시를 쓰지 않는 새로고침이다', () => {
    expect(shortcutFor(press('KeyR', { control: true, shift: true }))).toBe('hard-reload')
    expect(shortcutFor(press('KeyR', { shift: true }))).toBeNull()
  })

  test('찾기, 배율, 개발자 도구 단축키를 알아본다', () => {
    expect(shortcutFor(control('KeyF'))).toBe('find')
    expect(['Equal', 'NumpadAdd'].map((code) => shortcutFor(control(code)))).toEqual(['zoom-in', 'zoom-in'])
    expect(shortcutFor(press('Equal', { control: true, shift: true }))).toBe('zoom-in')
    expect(['Minus', 'Digit0'].map((code) => shortcutFor(control(code)))).toEqual(['zoom-out', 'zoom-reset'])
    expect(shortcutFor(press('F12'))).toBe('devtools')
    expect(shortcutFor(press('KeyT', { control: true, shift: true }))).toBe('reopen-tab')
    expect(shortcutFor(press('KeyS', { control: true, shift: true }))).toBe('capture')
    expect(shortcutFor(press('KeyS', { control: true }))).toBeNull()
    expect(shortcutFor(press('KeyI', { control: true, shift: true }))).toBe('devtools')
  })

  test('다른 보조 키를 함께 누르면 가로채지 않는다', () => {
    for (const extra of [{ alt: true }, { shift: true }, { meta: true }]) {
      expect(shortcutFor(press('KeyW', { control: true, ...extra }))).toBeNull()
    }
  })

  test('글자 입력과 편집 단축키는 가로채지 않는다', () => {
    expect(shortcutFor(press('KeyK'))).toBeNull()
    for (const code of ['KeyA', 'KeyC', 'KeyV', 'KeyX', 'KeyZ']) {
      expect(shortcutFor(control(code))).toBeNull()
    }
  })

  test('키를 뗄 때는 동작하지 않는다', () => {
    expect(shortcutFor(press('KeyK', { control: true, type: 'keyUp' }))).toBeNull()
  })
})

describe('bindShortcuts', () => {
  const run = vi.fn()
  const preventDefault = vi.fn()

  async function send(input: Input): Promise<void> {
    const contents = new EventEmitter()
    bindShortcuts(contents as unknown as WebContents, run)
    contents.emit('before-input-event', { preventDefault }, input)
    await new Promise((resolve) => setImmediate(resolve))
  }

  beforeEach(() => vi.clearAllMocks())

  test('누르고 있는 Ctrl+W는 탭을 더 닫지 않고, 페이지에도 전달하지 않는다', async () => {
    await send(press('KeyW', { control: true, isAutoRepeat: true }))
    expect(run).not.toHaveBeenCalled()
    expect(preventDefault).toHaveBeenCalledTimes(1)
    await send(control('KeyW'))
    expect(run.mock.calls).toEqual([['close-tab']])
  })

  test('다른 키는 전달한다', async () => {
    await send(press('KeyA'))
    expect(run).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
  })
})
