import type { AutoStartStatus } from '../shared/ipc-shell'
import type { Result } from '../shared/types'
import { fail } from './store/list-file'

/** electron의 app에서 쓰는 부분. */
export interface LoginItems {
  readonly isPackaged: boolean
  getLoginItemSettings(): { openAtLogin: boolean; executableWillLaunchAtLogin?: boolean }
  setLoginItemSettings(settings: { openAtLogin: boolean }): void
}

export interface AutoStart {
  status(): AutoStartStatus
  set(enabled: boolean): Result<AutoStartStatus>
}

const DEV_ONLY = '설치한 앱에서만 켤 수 있습니다.'
const NOT_SET = '시작 프로그램 설정을 바꾸지 못했습니다.'

/** Windows의 시작 프로그램 등록. 켜짐 여부는 Windows에 있으므로 따로 저장하지 않는다. */
export function createAutoStart(app: LoginItems): AutoStart {
  const status = (): AutoStartStatus => {
    // 개발 실행의 실행 파일은 electron.exe라서 등록하면 안 된다.
    if (!app.isPackaged) return { supported: false, enabled: false }
    const { openAtLogin, executableWillLaunchAtLogin } = app.getLoginItemSettings()
    return { supported: true, enabled: openAtLogin && executableWillLaunchAtLogin !== false }
  }
  return {
    status,
    set(enabled) {
      if (!app.isPackaged) return fail(DEV_ONLY)
      try {
        app.setLoginItemSettings({ openAtLogin: enabled })
        return { ok: true, value: status() }
      } catch {
        return fail(NOT_SET)
      }
    }
  }
}
