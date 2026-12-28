import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createQuitPath } from './quit'

/** Electron의 app처럼, will-quit를 막지 않으면 끝난다. */
function fakeApp(log: string[]) {
  const listeners: ((event: { preventDefault(): void }) => void)[] = []
  const app = {
    on(_name: 'will-quit', listener: (event: { preventDefault(): void }) => void) {
      listeners.push(listener)
    },
    quit() {
      let prevented = false
      listeners.forEach((listener) => listener({ preventDefault: () => (prevented = true) }))
      log.push(prevented ? 'held' : 'quit')
    }
  }
  return app
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('종료 절차', () => {
  const setup = (tasks?: (() => Promise<void>)[]) => {
    const log: string[] = []
    const app = fakeApp(log)
    const path = createQuitPath(app, 3000)
    path.finishBefore(
      tasks ?? [async () => void log.push('cookies'), async () => void log.push('clipboard')]
    )
    return { log, app, path }
  }

  test('할 일을 마친 뒤에 끝낸다', async () => {
    const { log, app } = setup()
    app.quit()
    await vi.advanceTimersByTimeAsync(10)
    expect(log).toEqual(['cookies', 'clipboard', 'held', 'quit'])
  })

  test('업데이트 설치는 할 일을 마친 뒤에 시작한다', async () => {
    const { log, path } = setup()
    path.quitThen(() => log.push('install'))
    await vi.advanceTimersByTimeAsync(10)
    expect(log).toEqual(['cookies', 'clipboard', 'held', 'install', 'quit'])
  })

  test('다시 시작을 취소하면 다음 보통의 종료에서 설치하지 않는다', async () => {
    const log: string[] = []
    const app = fakeApp(log)
    const requestQuit = vi.fn()
    const path = createQuitPath(app, 3000, requestQuit)
    path.finishBefore([])
    path.quitThen(() => log.push('install'))
    expect(requestQuit).toHaveBeenCalledTimes(1)
    path.cancel()
    app.quit()
    await vi.advanceTimersByTimeAsync(10)
    expect(log).toEqual(['held', 'quit'])
  })

  test('취소한 뒤 다시 고르면 설치한다', async () => {
    const { log, app, path } = setup([])
    path.quitThen(() => log.push('first'))
    path.cancel()
    path.quitThen(() => log.push('second'))
    app.quit()
    await vi.advanceTimersByTimeAsync(10)
    expect(log).toContain('second')
    expect(log).not.toContain('first')
  })

  test('보통의 종료에는 설치를 시작하지 않는다', async () => {
    const { log, app } = setup()
    app.quit()
    await vi.advanceTimersByTimeAsync(10)
    expect(log).not.toContain('install')
  })

  test('오래 걸리거나 실패하는 일은 기다리지 않는다', async () => {
    const { log, app } = setup([
      () => new Promise<void>(() => undefined),
      async () => Promise.reject(new Error('flush'))
    ])
    app.quit()
    await vi.advanceTimersByTimeAsync(2999)
    expect(log).toEqual(['held'])
    await vi.advanceTimersByTimeAsync(10)
    expect(log).toEqual(['held', 'quit'])
  })
})
