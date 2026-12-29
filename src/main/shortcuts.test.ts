import { EventEmitter } from 'node:events'
import type { Input, WebContents } from 'electron'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { bindShortcuts, runPageKey, shortcutFor } from './shortcuts'

function press(code: string, overrides: Partial<Input> = {}): Input {
  const released = { control: false, alt: false, shift: false, meta: false }
  return { type: 'keyDown', code, key: '', ...released, ...overrides } as Input
}

const control = (code: string): Input => press(code, { control: true })
const controlShift = (code: string): Input => press(code, { control: true, shift: true })
const alt = (code: string): Input => press(code, { alt: true })

const names = (inputs: readonly Input[]): unknown[] => inputs.map(shortcutFor)

describe('shortcutFor', () => {
  test('Ctrl+K는 검색, Ctrl+W는 탭 닫기, Ctrl+R과 F5는 새로고침이다', () => {
    expect(shortcutFor(control('KeyK'))).toBe('search')
    expect(shortcutFor(control('KeyW'))).toBe('close-tab')
    expect(shortcutFor(control('KeyR'))).toBe('reload')
    expect(shortcutFor(press('F5'))).toBe('reload')
  })

  test('캐시를 쓰지 않는 새로고침은 키가 네 가지다', () => {
    const inputs = [controlShift('KeyR'), control('F5'), press('F5', { shift: true })]
    expect(names(inputs)).toEqual(['hard-reload', 'hard-reload', 'hard-reload'])
    expect(shortcutFor(press('KeyR', { shift: true }))).toBeNull()
  })

  test('찾기, 배율, 개발자 도구 단축키를 알아본다', () => {
    expect(shortcutFor(control('KeyF'))).toBe('find')
    expect(names([control('Equal'), control('NumpadAdd'), controlShift('Equal')])).toEqual(['zoom-in', 'zoom-in', 'zoom-in'])
    expect(names([control('Minus'), control('Digit0')])).toEqual(['zoom-out', 'zoom-reset'])
    expect(names([press('F12'), controlShift('KeyI'), controlShift('KeyJ')])).toEqual(['devtools', 'devtools', 'devtools'])
  })

  test('탭 단축키를 알아본다', () => {
    const inputs = [control('KeyT'), controlShift('KeyT'), control('F4'), control('Tab'), controlShift('Tab')]
    expect(names(inputs)).toEqual(['new-tab', 'reopen-tab', 'close-tab', 'next-tab', 'previous-tab'])
    expect(names([control('PageDown'), control('PageUp')])).toEqual(['next-tab', 'previous-tab'])
    expect(names([controlShift('PageUp'), controlShift('PageDown')])).toEqual(['move-tab-left', 'move-tab-right'])
    expect(names([control('Digit1'), control('Numpad8'), control('Digit9')])).toEqual(['tab-1', 'tab-8', 'last-tab'])
  })

  test('주소, 이동, 창 단축키를 알아본다', () => {
    expect(names([control('KeyL'), alt('KeyD'), press('F6')])).toEqual(['focus-address', 'focus-address', 'focus-address'])
    expect(names([control('KeyE'), controlShift('KeyA')])).toEqual(['search', 'search'])
    expect(names([alt('ArrowLeft'), alt('ArrowRight'), alt('Home'), press('Escape')])).toEqual(['back', 'forward', 'home', 'stop'])
    expect(names([controlShift('KeyW'), press('F11')])).toEqual(['close-window', 'fullscreen'])
  })

  test('페이지 다루기 단축키를 알아본다', () => {
    expect(names([press('F3'), control('KeyG')])).toEqual(['find-next', 'find-next'])
    expect(names([press('F3', { shift: true }), controlShift('KeyG')])).toEqual(['find-previous', 'find-previous'])
    expect(names([control('KeyP'), control('KeyS'), control('KeyU')])).toEqual(['print', 'save', 'view-source'])
    expect(names([control('KeyJ'), control('KeyD'), controlShift('KeyB'), controlShift('KeyS')])).toEqual([
      'downloads',
      'bookmark',
      'toggle-sidebar',
      'capture'
    ])
  })

  test('다른 보조 키를 함께 누르면 가로채지 않는다', () => {
    expect(shortcutFor(press('KeyW', { control: true, alt: true }))).toBeNull()
    expect(shortcutFor(press('KeyW', { control: true, meta: true }))).toBeNull()
    expect(shortcutFor(press('ArrowLeft', { control: true, alt: true }))).toBeNull()
    expect(shortcutFor(press('ArrowLeft', { alt: true, shift: true }))).toBeNull()
  })

  test('글자 입력과 편집 단축키는 가로채지 않는다', () => {
    expect(shortcutFor(press('KeyK'))).toBeNull()
    for (const code of ['KeyA', 'KeyC', 'KeyV', 'KeyX', 'KeyZ', 'KeyY', 'ArrowLeft', 'Home', 'Tab']) {
      expect(shortcutFor(press(code, { control: code.startsWith('Key') }))).toBeNull()
    }
    expect(shortcutFor(controlShift('KeyV'))).toBeNull()
  })

  test('키를 뗄 때는 동작하지 않는다', () => {
    expect(shortcutFor(press('KeyK', { control: true, type: 'keyUp' }))).toBeNull()
  })
})

const run = vi.fn()
const preventDefault = vi.fn()
const tick = (): Promise<unknown> => new Promise((resolve) => setImmediate(resolve))

function bound(pageKeys: boolean): { contents: WebContents; send(input: Input): Promise<unknown> } {
  const emitter = new EventEmitter()
  const contents = emitter as unknown as WebContents
  bindShortcuts(contents, run, { pageKeys })
  return {
    contents,
    send: (input) => {
      emitter.emit('before-input-event', { preventDefault }, input)
      return tick()
    }
  }
}

beforeEach(() => vi.clearAllMocks())

describe('bindShortcuts', () => {
  test('누르고 있는 Ctrl+W는 탭을 더 닫지 않고, 페이지에도 전달하지 않는다', async () => {
    const { send } = bound(false)
    await send(press('KeyW', { control: true, isAutoRepeat: true }))
    expect(run).not.toHaveBeenCalled()
    expect(preventDefault).toHaveBeenCalledTimes(1)
    await send(control('KeyW'))
    expect(run.mock.calls).toEqual([['close-tab']])
  })

  test('다른 키는 전달한다', async () => {
    await bound(false).send(press('KeyA'))
    expect(run).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
  })

  test('사이트 화면에서는 페이지가 쓸 수 있는 키를 페이지에 먼저 준다', async () => {
    const { send } = bound(true)
    await send(control('KeyS'))
    await send(press('Escape'))
    expect(run).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
    await send(control('KeyW'))
    expect(run.mock.calls).toEqual([['close-tab']])
  })

  test('앱 화면에서는 바로 하지만, Esc는 창과 찾기 띠가 쓰게 둔다', async () => {
    const { send } = bound(false)
    await send(press('Escape'))
    expect(preventDefault).not.toHaveBeenCalled()
    await send(control('KeyS'))
    expect(run.mock.calls).toEqual([['save']])
  })
})

describe('handles', () => {
  test('이 화면이 하지 않는 키는 페이지에 둔다', async () => {
    const emitter = new EventEmitter()
    const handles = (shortcut: unknown): boolean => shortcut === 'close-tab'
    bindShortcuts(emitter as unknown as WebContents, run, { handles })
    emitter.emit('before-input-event', { preventDefault }, control('PageDown'))
    await tick()
    expect(preventDefault).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
    emitter.emit('before-input-event', { preventDefault }, control('KeyW'))
    await tick()
    expect(run.mock.calls).toEqual([['close-tab']])
  })
})

describe('runPageKey', () => {
  const key = (code: string, more: object = {}): object => ({
    code,
    control: true,
    alt: false,
    shift: false,
    repeat: false,
    ...more
  })

  test('페이지가 쓰지 않은 키의 동작을 한다', async () => {
    const { contents } = bound(true)
    runPageKey(contents, key('KeyS'))
    runPageKey(contents, key('Escape', { control: false }))
    await tick()
    expect(run.mock.calls).toEqual([['save'], ['stop']])
  })

  test('앱이 먼저 가로채는 키는 화면이 알려도 다시 하지 않는다', async () => {
    const { contents } = bound(true)
    runPageKey(contents, key('KeyW'))
    await tick()
    expect(run).not.toHaveBeenCalled()
  })

  test('누르고 있는 Ctrl+P는 한 번만 인쇄한다', async () => {
    const { contents } = bound(true)
    runPageKey(contents, key('KeyP', { repeat: true }))
    await tick()
    expect(run).not.toHaveBeenCalled()
  })

  test('형식이 다르거나 단축키를 걸지 않은 화면의 요청은 버린다', async () => {
    const { contents } = bound(true)
    for (const value of [null, 'KeyS', {}, key('KeyS', { control: 'yes' }), key('__proto__')]) {
      runPageKey(contents, value)
    }
    runPageKey(bound(false).contents, key('KeyS'))
    await tick()
    expect(run).not.toHaveBeenCalled()
  })
})
