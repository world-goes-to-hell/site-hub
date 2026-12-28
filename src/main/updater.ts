import type { AppUpdater } from 'electron-updater'
import type { UpdatePhase, UpdateStatus } from '../shared/ipc-shell'

const CHECK_INTERVAL_MS = 60 * 60 * 1000

/** electron-updater의 autoUpdater에서 쓰는 부분. */
export type UpdaterSource = Pick<
  AppUpdater,
  'autoDownload' | 'autoInstallOnAppQuit' | 'on' | 'checkForUpdates' | 'quitAndInstall'
>

export interface UpdaterOptions {
  readonly appVersion: string
  /** 기본 선택은 "나중에"여야 한다. */
  confirmRestart(version: string): Promise<boolean>
  /** 쿠키 저장 같은 종료 절차를 마친 뒤 action을 실행하고 앱을 끝낸다. */
  quitThen(action: () => void): void
  now?(): Date
}

export interface Updater {
  status(): UpdateStatus
  check(): void
  install(): void
}

interface Progress {
  readonly phase: UpdatePhase
  readonly version: string
  readonly percent: number
  readonly checkedAt: Date | null
}

type Update = (change: Partial<Progress>) => void

const two = (value: number): string => String(value).padStart(2, '0')

function checkedText(checkedAt: Date, now: Date): string {
  const today = checkedAt.toDateString() === now.toDateString()
  const day = today ? '오늘' : `${checkedAt.getMonth() + 1}월 ${checkedAt.getDate()}일`
  return `${day} ${two(checkedAt.getHours())}:${two(checkedAt.getMinutes())}`
}

function messageOf({ phase, version, percent, checkedAt }: Progress, now: Date): string {
  switch (phase) {
    case 'unconfigured':
      return '업데이트 서버가 설정되어 있지 않습니다.'
    case 'idle':
      return '아직 업데이트를 확인하지 않았습니다.'
    case 'checking':
      return '확인하는 중입니다…'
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
  checkedAt: null
})

export function unconfiguredUpdater(appVersion: string): Updater {
  const progress = start('unconfigured')
  return {
    status: () => ({ appVersion, phase: progress.phase, message: messageOf(progress, new Date()) }),
    check: () => undefined,
    install: () => undefined
  }
}

/**
 * 내려받은 뒤에는 정시 확인의 결과가 설치 가능 상태를 덮지 않는다.
 * 더 새 버전이 나온 때에만 다시 내려받는 상태가 된다.
 */
function watch(source: UpdaterSource, current: () => Progress, update: Update, now: () => Date) {
  const unlessReady = (change: Partial<Progress>): void => {
    if (current().phase !== 'ready') update(change)
  }
  source.on('checking-for-update', () => unlessReady({ phase: 'checking' }))
  source.on('update-not-available', () => unlessReady({ phase: 'latest', checkedAt: now() }))
  source.on('error', () => unlessReady({ phase: 'failed' }))
  source.on('update-available', ({ version }) => {
    if (current().phase === 'ready' && current().version === version) return
    update({ phase: 'downloading', version, percent: 0 })
  })
  source.on('download-progress', ({ percent }) => {
    const rounded = Math.round(percent)
    if (current().phase === 'downloading' && current().percent !== rounded) {
      update({ percent: rounded })
    }
  })
}

/** 실패해도 상태만 바꾼다. 확인하지 못해도 앱은 그대로 써야 한다. */
function checker(source: UpdaterSource, onFailure: () => void): () => void {
  return () => {
    const run = async (): Promise<void> => {
      const result = await source.checkForUpdates()
      // 내려받기 실패는 error 이벤트로도 온다. 여기서는 거부가 남지 않게만 한다.
      result?.downloadPromise?.catch(onFailure)
    }
    run().catch(onFailure)
  }
}

/** 버전마다 한 번만 묻는다. 정시 확인은 같은 버전의 내려받기 완료를 다시 알린다. */
function restartQuestion(options: UpdaterOptions, install: () => void): (version: string) => void {
  let asked = ''
  return (version) => {
    if (asked === version) return
    asked = version
    options.confirmRestart(version).then(
      (restart) => restart && install(),
      // 묻지 못하면 앱을 끝낼 때 설치된다.
      () => undefined
    )
  }
}

/** 시작할 때와 1시간마다 확인하고, 내려받으면 지금 다시 시작할지 묻는다. */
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
  const install = (): void => {
    if (progress.phase !== 'ready') return
    options.quitThen(() => autoUpdater.quitAndInstall(true, true))
  }
  const ask = restartQuestion(options, install)
  const check = checker(autoUpdater, () => {
    if (progress.phase !== 'ready') update({ phase: 'failed' })
  })
  const checkUnlessReady = (): void => {
    if (progress.phase !== 'ready') check()
  }

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  watch(autoUpdater, () => progress, update, now)
  autoUpdater.on('update-downloaded', ({ version }) => {
    update({ phase: 'ready', version })
    ask(version)
  })
  check()
  setInterval(check, CHECK_INTERVAL_MS)
  return { status, check: checkUnlessReady, install }
}
