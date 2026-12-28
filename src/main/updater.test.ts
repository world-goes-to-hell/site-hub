import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { startUpdater, unconfiguredUpdater, type UpdaterSource } from './updater'

const HOUR = 60 * 60 * 1000

/** 시험에서 쓰는 electron-updater의 autoUpdater. */
function fakeSource() {
  const source = Object.assign(new EventEmitter(), {
    // electron-updater의 처음 값이다.
    autoDownload: true,
    autoInstallOnAppQuit: true,
    checkForUpdates: vi.fn(async (): Promise<unknown> => null),
    downloadUpdate: vi.fn(async (): Promise<unknown> => []),
    quitAndInstall: vi.fn()
  })
  return source
}

function setup(
  source = fakeSource(),
  confirm = vi.fn(async () => false),
  confirmDownload = vi.fn(async () => false)
) {
  const notify = vi.fn()
  const quits: (() => void)[] = []
  let time = new Date(2026, 11, 22, 9, 12)
  const updater = startUpdater(source as unknown as UpdaterSource, notify, {
    appVersion: '0.1.0',
    confirmDownload,
    confirmRestart: confirm,
    quitThen: (action) => quits.push(action),
    now: () => time
  })
  const setTime = (next: Date): void => {
    time = next
  }
  return { source, updater, notify, confirm, confirmDownload, quits, setTime }
}

/** 확인 요청과 답이 처리될 때까지 기다린다. */
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('확인 시점', () => {
  test('시작할 때와 1시간마다 확인한다', async () => {
    const { source } = setup()
    expect(source.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(HOUR - 1)
    expect(source.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(source.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  test('묻지 않고 내려받거나 앱을 끝낼 때 설치하지 않는다', () => {
    const { source } = setup()
    expect(source.autoDownload).toBe(false)
    expect(source.autoInstallOnAppQuit).toBe(false)
  })
})

describe('확인 실패는 앱 사용을 막지 않는다', () => {
  const failed = {
    appVersion: '0.1.0',
    phase: 'failed',
    message: '업데이트를 확인하지 못했습니다. 네트워크를 확인하세요.'
  }

  test('요청이 거부되면 실패로 표시하고 다음 시각에 다시 확인한다', async () => {
    const source = fakeSource()
    source.checkForUpdates.mockRejectedValue(new Error('ECONNREFUSED'))
    const { updater } = setup(source)
    await settle()
    expect(updater.status()).toEqual(failed)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(source.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  test('요청이 바로 던져도 밖으로 내보내지 않는다', async () => {
    const source = fakeSource()
    source.checkForUpdates.mockImplementation(() => {
      throw new Error('app-update.yml이 깨졌습니다')
    })
    const { updater } = setup(source)
    await settle()
    expect(updater.status()).toEqual(failed)
  })

  test('내려받기에 실패하면 그렇게 알리고 다시 받을 수 있다', async () => {
    const source = fakeSource()
    source.downloadUpdate.mockRejectedValueOnce(new Error('sha512 mismatch'))
    const { updater } = setup(source)
    source.emit('update-available', { version: '0.2.0' })
    updater.download()
    source.emit('error', new Error('sha512 mismatch'))
    await settle()
    expect(updater.status()).toMatchObject({
      phase: 'available',
      message: '새 버전 0.2.0을 내려받지 못했습니다. 다시 시도하세요.'
    })
    updater.download()
    expect(source.downloadUpdate).toHaveBeenCalledTimes(2)
    expect(updater.status().phase).toBe('downloading')
  })

  test('error 이벤트는 실패로 표시한다', () => {
    const { source, updater } = setup()
    source.emit('error', new Error('boom'))
    expect(updater.status()).toEqual(failed)
  })
})

describe('상태 줄', () => {
  test('확인 중, 최신, 내려받는 중, 설치 가능을 알린다', () => {
    const { source, updater, notify } = setup()
    const message = (): string => updater.status().message

    source.emit('checking-for-update')
    expect(message()).toBe('확인하는 중입니다…')
    source.emit('update-not-available', { version: '0.1.0' })
    expect(message()).toBe('최신 버전입니다. (오늘 09:12 확인)')
    source.emit('update-available', { version: '0.2.0' })
    expect(message()).toBe('새 버전 0.2.0이 있습니다.')
    updater.download()
    source.emit('download-progress', { percent: 45.4 })
    expect(message()).toBe('새 버전 0.2.0을 내려받는 중입니다. (45%)')
    source.emit('update-downloaded', { version: '0.2.0' })
    expect(message()).toBe('새 버전 0.2.0을 설치할 수 있습니다.')
    expect(notify).toHaveBeenLastCalledWith(message(), updater.status())
    expect(updater.status().phase).toBe('ready')
  })

  test('확인한 날이 지나면 날짜를 보여 준다', () => {
    const { source, updater, setTime } = setup()
    source.emit('update-not-available', { version: '0.1.0' })
    setTime(new Date(2026, 11, 23, 8, 0))
    expect(updater.status().message).toBe('최신 버전입니다. (12월 22일 09:12 확인)')
  })

  test('진행률이 같으면 다시 알리지 않는다', () => {
    const { source, updater, notify } = setup()
    source.emit('update-available', { version: '0.2.0' })
    updater.download()
    notify.mockClear()
    source.emit('download-progress', { percent: 10.1 })
    source.emit('download-progress', { percent: 10.2 })
    expect(notify).toHaveBeenCalledTimes(1)
  })
})

describe('내려받기 확인', () => {
  test('나중에를 고르면 받지 않고, 설정 창에서 받을 수 있다', async () => {
    const { source, updater, confirmDownload } = setup()
    source.emit('update-available', { version: '0.2.0' })
    await settle()
    expect(confirmDownload).toHaveBeenCalledWith('0.2.0')
    expect(source.downloadUpdate).not.toHaveBeenCalled()
    updater.download()
    expect(source.downloadUpdate).toHaveBeenCalledOnce()
  })

  test('내려받기를 고르면 받고, 받는 동안에는 다시 확인하지 않는다', async () => {
    const source = fakeSource()
    const accept = vi.fn(async () => true)
    const { updater } = setup(source, undefined, accept)
    source.emit('update-available', { version: '0.2.0' })
    await settle()
    expect(updater.status().phase).toBe('downloading')
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(source.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  test('같은 버전은 한 번만 묻고, 정시 확인의 실패가 상태를 덮지 않는다', async () => {
    const { source, updater, confirmDownload } = setup()
    source.emit('update-available', { version: '0.2.0' })
    source.emit('checking-for-update')
    source.emit('update-available', { version: '0.2.0' })
    source.emit('error', new Error('offline'))
    await settle()
    expect(confirmDownload).toHaveBeenCalledTimes(1)
    expect(updater.status().phase).toBe('available')
    // 공개를 거둔 버전은 더 권하지 않는다.
    source.emit('update-not-available', { version: '0.1.0' })
    expect(updater.status().phase).toBe('latest')
  })

  test('묻는 동안 더 새 버전이 나오면 앞의 답으로 받지 않는다', async () => {
    const source = fakeSource()
    const answers: ((accepted: boolean) => void)[] = []
    const ask = vi.fn(() => new Promise<boolean>((resolve) => answers.push(resolve)))
    setup(source, undefined, ask)
    source.emit('update-available', { version: '0.2.0' })
    source.emit('update-available', { version: '0.3.0' })
    answers[0](true)
    await settle()
    expect(source.downloadUpdate).not.toHaveBeenCalled()
    answers[1](true)
    await settle()
    expect(source.downloadUpdate).toHaveBeenCalledOnce()
  })
})

describe('다시 시작 확인', () => {
  test('나중에를 고르면 끝내지 않는다', async () => {
    const { source, confirm, quits } = setup()
    source.emit('update-downloaded', { version: '0.2.0' })
    await settle()
    expect(confirm).toHaveBeenCalledWith('0.2.0')
    expect(quits).toEqual([])
    expect(source.quitAndInstall).not.toHaveBeenCalled()
  })

  test('지금 다시 시작을 고르면 종료 절차를 거쳐 설치한다', async () => {
    const source = fakeSource()
    const { quits } = setup(
      source,
      vi.fn(async () => true)
    )
    source.emit('update-downloaded', { version: '0.2.0' })
    await settle()
    expect(quits).toHaveLength(1)
    // 설치 프로그램은 종료 절차가 끝난 뒤에 띄운다.
    expect(source.quitAndInstall).not.toHaveBeenCalled()
    quits[0]()
    expect(source.quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  test('같은 버전을 다시 확인해도 한 번만 묻고 설치 가능 상태를 지킨다', async () => {
    const { source, updater, confirm } = setup()
    source.emit('update-downloaded', { version: '0.2.0' })
    await settle()
    source.emit('checking-for-update')
    source.emit('update-available', { version: '0.2.0' })
    source.emit('download-progress', { percent: 3 })
    source.emit('update-not-available', { version: '0.1.0' })
    source.emit('error', new Error('offline'))
    expect(updater.status().phase).toBe('ready')
    source.emit('update-downloaded', { version: '0.2.0' })
    await settle()
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  test('더 새 버전을 받으면 다시 묻는다', async () => {
    const { source, updater, confirm } = setup()
    source.emit('update-downloaded', { version: '0.2.0' })
    await settle()
    source.emit('update-available', { version: '0.3.0' })
    expect(updater.status().phase).toBe('available')
    source.emit('update-downloaded', { version: '0.3.0' })
    await settle()
    expect(confirm).toHaveBeenLastCalledWith('0.3.0')
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  test('묻는 창이 실패해도 앱은 계속 쓴다', async () => {
    const source = fakeSource()
    const { updater, quits } = setup(
      source,
      vi.fn(async (): Promise<boolean> => Promise.reject(new Error('no window')))
    )
    source.emit('update-downloaded', { version: '0.2.0' })
    await settle()
    expect(updater.status().phase).toBe('ready')
    expect(quits).toEqual([])
  })
})

describe('설정 창에서 하는 동작', () => {
  test('확인 버튼은 바로 확인한다', () => {
    const { source, updater } = setup()
    updater.check()
    expect(source.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  test('설치할 것이 있으면 설치 버튼이 종료 절차를 시작하고, 확인은 다시 하지 않는다', () => {
    const { source, updater, quits } = setup()
    updater.install()
    expect(quits).toEqual([])
    source.emit('update-downloaded', { version: '0.2.0' })
    updater.check()
    expect(source.checkForUpdates).toHaveBeenCalledTimes(1)
    updater.install()
    expect(quits).toHaveLength(1)
  })

  test('업데이트 서버가 없으면 확인하지 않고 그렇게 알린다', async () => {
    const updater = unconfiguredUpdater('0.1.0')
    updater.check()
    updater.download()
    updater.install()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(vi.getTimerCount()).toBe(0)
    expect(updater.status()).toEqual({
      appVersion: '0.1.0',
      phase: 'unconfigured',
      message: '업데이트 서버가 설정되어 있지 않습니다.'
    })
  })
})
