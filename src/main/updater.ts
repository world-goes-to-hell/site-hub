import type { AppUpdater } from 'electron-updater'
import type { UpdatePhase, UpdateStatus } from '../shared/ipc-shell'

const CHECK_INTERVAL_MS = 60 * 60 * 1000

/** electron-updater의 autoUpdater에서 쓰는 부분. */
export type UpdaterSource = Pick<
  AppUpdater,
  'autoDownload' | 'autoInstallOnAppQuit' | 'on' | 'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall'
>

export interface UpdaterOptions {
  readonly appVersion: string
  /** 새 버전을 내려받을지 묻는다. 기본 선택은 "나중에"여야 한다. */
  confirmDownload(version: string): Promise<boolean>
  /** 내려받은 버전을 지금 설치할지 묻는다. 기본 선택은 "나중에"여야 한다. */
  confirmRestart(version: string): Promise<boolean>
  /** 쿠키 저장 같은 종료 절차를 마친 뒤 action을 실행하고 앱을 끝낸다. */
  quitThen(action: () => void): void
  now?(): Date
}

export interface Updater {
  status(): UpdateStatus
  check(): void
  /** 찾은 새 버전을 내려받는다. */
  download(): void
  install(): void
}

interface Progress {
  readonly phase: UpdatePhase
  readonly version: string
  readonly percent: number
  readonly checkedAt: Date | null
  /** 마지막 내려받기가 실패했다. */
  readonly downloadFailed: boolean
}

type Update = (change: Partial<Progress>) => void

const two = (value: number): string => String(value).padStart(2, '0')

function checkedText(checkedAt: Date, now: Date): string {
  const today = checkedAt.toDateString() === now.toDateString()
  const day = today ? '오늘' : `${checkedAt.getMonth() + 1}월 ${checkedAt.getDate()}일`
  return `${day} ${two(checkedAt.getHours())}:${two(checkedAt.getMinutes())}`
}

function messageOf(progress: Progress, now: Date): string {
  const { phase, version, percent, checkedAt, downloadFailed } = progress
  switch (phase) {
    case 'unconfigured':
      return '업데이트 서버가 설정되어 있지 않습니다.'
    case 'idle':
      return '아직 업데이트를 확인하지 않았습니다.'
    case 'checking':
      return '확인하는 중입니다…'
    case 'available':
      return downloadFailed
        ? `새 버전 ${version}을 내려받지 못했습니다. 다시 시도하세요.`
        : `새 버전 ${version}이 있습니다.`
    case 'downloading':
      return `새 버전 ${version}을 내려받는 중입니다. (${percent}%)`
    case 'ready':
      return `새 버전 ${version}을 설치할 수 있습니다.`
    case 'latest':
      return `최신 버전입니다. (${checkedText(checkedAt ?? now, now)} 확인)`
    case 'failed':
      return '업데이트를 확인하지 못했습니다. 네트워크를 확인하세요.'
  }
}

const start = (phase: UpdatePhase): Progress => ({
  phase,
  version: '',
  percent: 0,
  checkedAt: null,
  downloadFailed: false
})

export function unconfiguredUpdater(appVersion: string): Updater {
  const progress = start('unconfigured')
  return {
    status: () => ({ appVersion, phase: progress.phase, message: messageOf(progress, new Date()) }),
    check: () => undefined,
    download: () => undefined,
    install: () => undefined
  }
}

/** 찾았거나 내려받은 버전이 있으면, 정시 확인의 진행과 실패가 그 상태를 덮지 않는다. */
const isFound = ({ phase }: Progress): boolean => phase === 'available' || phase === 'ready'

function watch(
  source: UpdaterSource,
  current: () => Progress,
  update: Update,
  now: () => Date,
  onFailure: () => void
): void {
  source.on('checking-for-update', () => {
    if (!isFound(current())) update({ phase: 'checking' })
  })
  source.on('update-not-available', () => {
    // 공개를 거둔 버전은 더 권하지 않는다. 이미 받은 것은 설치할 수 있다.
    if (current().phase !== 'ready') update({ phase: 'latest', checkedAt: now() })
  })
  source.on('error', onFailure)
  source.on('update-available', ({ version }) => {
    if (isFound(current()) && current().version === version) return
    update({ phase: 'available', version, downloadFailed: false })
  })
  source.on('download-progress', ({ percent }) => {
    const rounded = Math.round(percent)
    if (current().phase === 'downloading' && current().percent !== rounded) {
      update({ percent: rounded })
    }
  })
}

/** 버전마다 한 번만 묻는다. 정시 확인은 같은 버전을 다시 알린다. */
function askOnce(
  confirm: (version: string) => Promise<boolean>,
  accept: (version: string) => void
): (version: string) => void {
  let asked = ''
  return (version) => {
    if (asked === version) return
    asked = version
    confirm(version).then(
      (accepted) => accepted && accept(version),
      // 묻지 못해도 설정 창에서 고를 수 있다.
      () => undefined
    )
  }
}

/** 시작할 때와 1시간마다 확인한다. 내려받기와 설치는 사용자가 골랐을 때만 한다. */
export function startUpdater(
  autoUpdater: UpdaterSource,
  notify: (message: string, status: UpdateStatus) => void,
  options: UpdaterOptions
): Updater {
  const now = options.now ?? (() => new Date())
  let progress = start('idle')
  const status = (): UpdateStatus => {
    const { appVersion } = options
    return { appVersion, phase: progress.phase, message: messageOf(progress, now()) }
  }
  const update: Update = (change) => {
    progress = { ...progress, ...change }
    const next = status()
    notify(next.message, next)
  }
  /** 실패해도 상태만 바꾼다. 업데이트하지 못해도 앱은 그대로 써야 한다. */
  const onFailure = (): void => {
    if (progress.phase === 'downloading') update({ phase: 'available', downloadFailed: true })
    else if (!isFound(progress)) update({ phase: 'failed' })
  }
  const attempt = (task: () => Promise<unknown>): void => {
    const run = async (): Promise<void> => {
      await task()
    }
    run().catch(onFailure)
  }
  const check = (): void => {
    // 받는 중에 다시 확인하면 진행 상태가 지워진다.
    if (progress.phase !== 'downloading') attempt(() => autoUpdater.checkForUpdates())
  }
  const download = (): void => {
    if (progress.phase !== 'available') return
    update({ phase: 'downloading', percent: 0, downloadFailed: false })
    attempt(() => autoUpdater.downloadUpdate())
  }
  const install = (): void => {
    if (progress.phase !== 'ready') return
    options.quitThen(() => autoUpdater.quitAndInstall(true, true))
  }
  /** 묻는 동안 더 새 버전이 나왔으면, 앞서 물은 버전의 답은 쓰지 않는다. */
  const ifCurrent = (action: () => void) => (version: string) => {
    if (progress.version === version) action()
  }
  const askDownload = askOnce(options.confirmDownload, ifCurrent(download))
  const askInstall = askOnce(options.confirmRestart, ifCurrent(install))

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  watch(autoUpdater, () => progress, update, now, onFailure)
  autoUpdater.on('update-available', ({ version }) => {
    if (progress.phase === 'available') askDownload(version)
  })
  autoUpdater.on('update-downloaded', ({ version }) => {
    update({ phase: 'ready', version })
    askInstall(version)
  })
  check()
  setInterval(check, CHECK_INTERVAL_MS)
  return {
    status,
    check: () => {
      if (!isFound(progress)) check()
    },
    download,
    install
  }
}
