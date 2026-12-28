import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { askToClose } from './closing'

class FakeContents extends EventEmitter {
  destroyed = false
  isDestroyed = (): boolean => this.destroyed
  destroy = (): void => {
    this.destroyed = true
    this.emit('destroyed')
  }
}

let contents: FakeContents
const close = vi.fn()
const force = vi.fn()
const ask = (): Promise<boolean> =>
  askToClose(contents as unknown as WebContents, { close, force })
const listeners = (): number =>
  contents.listenerCount('destroyed') + contents.listenerCount('will-prevent-unload')

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  contents = new FakeContents()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('askToClose', () => {
  test('막지 않는 화면은 닫히면 true다', async () => {
    const closed = ask()
    expect(close).toHaveBeenCalledTimes(1)
    contents.destroy()
    expect(await closed).toBe(true)
    expect(listeners()).toBe(0)
  })

  test('머무르기를 고르면 false이고 나중에 강제로 닫지 않는다', async () => {
    const closed = ask()
    contents.emit('will-prevent-unload', { defaultPrevented: false })
    expect(await closed).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(force).not.toHaveBeenCalled()
    expect(listeners()).toBe(0)
  })

  test('나가기를 고르면 닫힐 때까지 기다린다', async () => {
    const closed = ask()
    contents.emit('will-prevent-unload', { defaultPrevented: true })
    contents.destroy()
    expect(await closed).toBe(true)
  })

  test('답이 없는 화면은 강제로 닫아 종료가 막히지 않게 한다', async () => {
    const closed = ask()
    await vi.advanceTimersByTimeAsync(5000)
    expect(await closed).toBe(true)
    expect(force).toHaveBeenCalledTimes(1)
    expect(listeners()).toBe(0)
  })

  test('이미 닫힌 화면에는 묻지 않는다', async () => {
    contents.destroy()
    expect(await ask()).toBe(true)
    expect(close).not.toHaveBeenCalled()
  })
})
