import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { askBeforeClose, type ClosableWindow } from './window-close'

const closeAll = vi.fn<() => Promise<boolean>>()
const onCancelled = vi.fn()
const settle = (): Promise<unknown> => new Promise((resolve) => setImmediate(resolve))

/** BrowserWindow처럼, close를 막지 않으면 닫힌다. */
class FakeWindow extends EventEmitter {
  closed = false
  isDestroyed = (): boolean => this.closed
  close = (): void => {
    let prevented = false
    this.emit('close', { preventDefault: () => (prevented = true) })
    this.closed = !prevented
  }
}

let window: FakeWindow
let tabs: number

beforeEach(() => {
  vi.resetAllMocks()
  window = new FakeWindow()
  tabs = 1
  const views = { hasTabs: () => tabs > 0, closeAll }
  askBeforeClose(window as unknown as ClosableWindow, views, onCancelled)
})

describe('앱 창 닫기', () => {
  test('열린 탭이 없으면 바로 닫는다', () => {
    tabs = 0
    window.close()
    expect(window.closed).toBe(true)
    expect(closeAll).not.toHaveBeenCalled()
  })

  test('트레이에 남기로 하면 묻지 않고 숨기며, 끝낼 때는 묻고 닫는다', async () => {
    closeAll.mockResolvedValue(true)
    const hide = vi.fn().mockReturnValueOnce(true).mockReturnValue(false)
    window = new FakeWindow()
    askBeforeClose(window as unknown as ClosableWindow, { hasTabs: () => true, closeAll }, onCancelled, hide)
    window.close()
    await settle()
    expect([window.closed, closeAll.mock.calls.length]).toEqual([false, 0])
    window.close()
    await settle()
    expect(window.closed).toBe(true)
    expect(hide).toHaveBeenCalledTimes(2)
  })

  test('탭을 모두 닫은 뒤에 창을 닫는다', async () => {
    closeAll.mockResolvedValue(true)
    window.close()
    expect(window.closed).toBe(false)
    await settle()
    expect(window.closed).toBe(true)
    expect(onCancelled).not.toHaveBeenCalled()
  })

  test('머무르기를 고르면 창이 남고, 다시 닫으면 다시 묻는다', async () => {
    closeAll.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    window.close()
    await settle()
    expect(window.closed).toBe(false)
    expect(onCancelled).toHaveBeenCalledTimes(1)
    window.close()
    await settle()
    expect(window.closed).toBe(true)
  })

  test('묻는 동안 다시 눌러도 한 번만 묻는다', async () => {
    closeAll.mockResolvedValue(false)
    window.close()
    window.close()
    await settle()
    expect(closeAll).toHaveBeenCalledTimes(1)
  })

  test('묻다가 오류가 나도 창을 닫을 수 있다', async () => {
    closeAll.mockRejectedValue(new Error('gone'))
    window.close()
    await settle()
    expect(window.closed).toBe(true)
  })
})
