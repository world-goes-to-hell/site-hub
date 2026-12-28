import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createClipboardGuard, type ClipboardGuard } from './clipboard-guard'

const SECRET = 'p@ss-secret'

let text: string
/** 다른 프로그램이 클립보드를 잡고 있는 동안. Windows의 Electron은 실패를 알리지 않는다. */
let held: boolean
let guard: ClipboardGuard

const writeSecret = vi.fn<(value: string) => Promise<void>>()
const readText = vi.fn<() => Promise<string>>()
const clear = vi.fn<() => void>()

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  text = ''
  held = false
  writeSecret.mockImplementation(async (value) => {
    if (!held) text = value
  })
  readText.mockImplementation(async () => (held ? '' : text))
  clear.mockImplementation(() => {
    if (!held) text = ''
  })
  guard = createClipboardGuard({ writeSecret, readText, clear })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('복사한 비밀번호', () => {
  test('30초 뒤 클립보드가 그대로면 지운다', async () => {
    await guard.copySecret(SECRET)
    await vi.advanceTimersByTimeAsync(29_999)
    expect(text).toBe(SECRET)
    await vi.advanceTimersByTimeAsync(1)
    expect(text).toBe('')
  })

  test('그 사이 다른 것을 복사했으면 지우지 않는다', async () => {
    await guard.copySecret(SECRET)
    text = '다른 글'
    await vi.advanceTimersByTimeAsync(30_000)
    expect(text).toBe('다른 글')
    expect(clear).not.toHaveBeenCalled()
  })

  test('다시 복사하면 30초를 새로 센다', async () => {
    await guard.copySecret('first')
    await vi.advanceTimersByTimeAsync(20_000)
    await guard.copySecret(SECRET)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(text).toBe(SECRET)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(text).toBe('')
  })

  test('쓰지 못하면 실패를 알리고, 앞서 복사한 것은 그대로 지운다', async () => {
    await guard.copySecret('first')
    writeSecret.mockRejectedValueOnce(new Error('busy'))
    await expect(guard.copySecret(SECRET)).rejects.toThrow('busy')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(text).toBe('')
  })
})

describe('dispose', () => {
  test('dispose(앱 종료)는 바로 지운다', async () => {
    await guard.copySecret(SECRET)
    await guard.dispose()
    expect(text).toBe('')
  })

  test('다른 것을 복사했으면 지우지 않는다', async () => {
    await guard.copySecret(SECRET)
    text = '다른 글'
    await guard.dispose()
    expect(text).toBe('다른 글')
  })

  test('복사한 것이 없으면 클립보드를 건드리지 않는다', async () => {
    await guard.dispose()
    expect(readText).not.toHaveBeenCalled()
    expect(clear).not.toHaveBeenCalled()
  })

  test('복사하는 중에 종료해도 지운다', async () => {
    let finish = (): void => undefined
    writeSecret.mockImplementationOnce(
      (value) =>
        new Promise((resolve) => {
          finish = () => {
            text = value
            resolve()
          }
        })
    )
    const copying = guard.copySecret(SECRET)
    await vi.advanceTimersByTimeAsync(0)
    const disposing = guard.dispose()
    finish()
    await Promise.all([copying, disposing])
    expect(text).toBe('')
  })

  test('종료한 뒤에는 복사하지 않는다', async () => {
    await guard.dispose()
    await expect(guard.copySecret(SECRET)).rejects.toThrow()
    expect(writeSecret).not.toHaveBeenCalled()
  })

  test('지울 때 읽지 못했으면 종료할 때 다시 시도한다', async () => {
    await guard.copySecret(SECRET)
    readText.mockRejectedValueOnce(new Error('locked'))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(text).toBe(SECRET)
    await guard.dispose()
    expect(text).toBe('')
  })
})

describe('다른 프로그램이 클립보드를 잡고 있을 때', () => {
  test('지우지 못하면 잠시 뒤 다시 시도한다', async () => {
    await guard.copySecret(SECRET)
    held = true
    await vi.advanceTimersByTimeAsync(30_000)
    expect(clear).not.toHaveBeenCalled()
    held = false
    await vi.advanceTimersByTimeAsync(1_000)
    expect(text).toBe('')
  })

  test('다시 시도는 끝이 있고, 그 뒤에도 종료할 때 지운다', async () => {
    await guard.copySecret(SECRET)
    held = true
    await vi.advanceTimersByTimeAsync(120_000)
    const reads = readText.mock.calls.length
    await vi.advanceTimersByTimeAsync(120_000)
    expect(readText.mock.calls.length).toBe(reads)
    held = false
    await guard.dispose()
    expect(text).toBe('')
  })

  test('종료하는 동안 놓이면 지운다', async () => {
    await guard.copySecret(SECRET)
    held = true
    const disposing = guard.dispose()
    await vi.advanceTimersByTimeAsync(1_000)
    held = false
    await vi.advanceTimersByTimeAsync(500)
    await disposing
    expect(text).toBe('')
  })

  test('끝내 놓이지 않아도 종료를 3초 넘게 붙잡지 않는다', async () => {
    await guard.copySecret(SECRET)
    held = true
    let done = false
    void guard.dispose().then(() => (done = true))
    await vi.advanceTimersByTimeAsync(2_500)
    expect(done).toBe(true)
    expect(clear).not.toHaveBeenCalled()
  })

  test('글이 없으면(그림을 복사한 경우 등) 지우지도 덮어쓰지도 않는다', async () => {
    await guard.copySecret(SECRET)
    text = ''
    await vi.advanceTimersByTimeAsync(120_000)
    await Promise.all([guard.dispose(), vi.advanceTimersByTimeAsync(3_000)])
    expect(clear).not.toHaveBeenCalled()
    expect(writeSecret).toHaveBeenCalledTimes(1)
  })

  test('clear()가 듣지 않아도 비밀번호는 남지 않는다', async () => {
    clear.mockImplementation(() => undefined)
    await guard.copySecret(SECRET)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(text).not.toBe(SECRET)
  })

  test('덮어쓰기가 듣지 않았으면 다시 시도한다', async () => {
    await guard.copySecret(SECRET)
    writeSecret.mockImplementationOnce(async () => undefined)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(text).toBe(SECRET)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(text).toBe('')
  })
})

describe('쓰기 확인', () => {
  /** 복사를 시작하고, 다시 시도하는 시간이 지나도록 시계를 돌린다. */
  const copy = async (value: string): Promise<unknown> => {
    const result = guard.copySecret(value).then(
      () => 'copied',
      (error: unknown) => error
    )
    await vi.advanceTimersByTimeAsync(1_000)
    return result
  }

  test('쓰였는지 읽어서 확인하고, 아니면 다시 쓴다', async () => {
    writeSecret.mockImplementationOnce(async () => undefined)
    expect(await copy(SECRET)).toBe('copied')
    expect(text).toBe(SECRET)
  })

  test('끝내 쓰이지 않으면 실패를 알리고, 앞서 복사한 것을 계속 지키며 지운다', async () => {
    await guard.copySecret('first')
    writeSecret.mockImplementation(async () => undefined)
    expect(await copy(SECRET)).toBeInstanceOf(Error)
    expect(text).toBe('first')
    writeSecret.mockImplementation(async (value) => {
      text = value
    })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(text).toBe('')
  })

  test('쓰였는데 확인만 못 한 값도 지운다', async () => {
    await guard.copySecret('first')
    readText.mockImplementation(async () => '')
    expect(await copy(SECRET)).toBeInstanceOf(Error)
    readText.mockImplementation(async () => text)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(text).toBe('')
  })

  test('처음 복사한 것을 확인하지 못해도 나중에 지운다', async () => {
    readText.mockImplementation(async () => '')
    expect(await copy(SECRET)).toBeInstanceOf(Error)
    readText.mockImplementation(async () => text)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(text).toBe('')
  })

  test('앞의 지우기 시간이 새로 복사하는 중에 되어도 새 값은 30초를 지킨다', async () => {
    await guard.copySecret('first')
    await vi.advanceTimersByTimeAsync(29_900)
    writeSecret.mockImplementationOnce(async () => undefined)
    writeSecret.mockImplementationOnce(async () => undefined)
    expect(await copy(SECRET)).toBe('copied')
    expect(text).toBe(SECRET)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(text).toBe('')
  })
})
