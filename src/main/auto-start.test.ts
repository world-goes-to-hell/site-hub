import { describe, expect, test, vi } from 'vitest'
import { createAutoStart, type LoginItems } from './auto-start'

function fakeApp(isPackaged: boolean, initial: { openAtLogin?: boolean; runs?: boolean } = {}) {
  let openAtLogin = initial.openAtLogin ?? false
  let runs = initial.runs ?? true
  const set = vi.fn((settings: { openAtLogin: boolean }) => {
    openAtLogin = settings.openAtLogin
    runs = true
  })
  const app: LoginItems = {
    isPackaged,
    getLoginItemSettings: () => ({ openAtLogin, executableWillLaunchAtLogin: runs }),
    setLoginItemSettings: set
  }
  return { app, set }
}

describe('PC를 켤 때 실행', () => {
  test('설치한 앱은 기본이 꺼짐이고 켜고 끌 수 있다', () => {
    const { app, set } = fakeApp(true)
    const autoStart = createAutoStart(app)
    expect(autoStart.status()).toEqual({ supported: true, enabled: false })
    expect(autoStart.set(true)).toEqual({ ok: true, value: { supported: true, enabled: true } })
    expect(autoStart.set(false)).toEqual({ ok: true, value: { supported: true, enabled: false } })
    expect(set.mock.calls).toEqual([[{ openAtLogin: true }], [{ openAtLogin: false }]])
  })

  test('작업 관리자에서 끈 항목은 꺼짐으로 보인다', () => {
    const { app } = fakeApp(true, { openAtLogin: true, runs: false })
    expect(createAutoStart(app).status().enabled).toBe(false)
  })

  test('개발 실행에서는 등록하지 않는다', () => {
    const { app, set } = fakeApp(false, { openAtLogin: true })
    const autoStart = createAutoStart(app)
    expect(autoStart.status()).toEqual({ supported: false, enabled: false })
    expect(autoStart.set(true).ok).toBe(false)
    expect(set).not.toHaveBeenCalled()
  })

  test('등록에 실패하면 이유를 알린다', () => {
    const { app } = fakeApp(true)
    app.setLoginItemSettings = () => {
      throw new Error('registry')
    }
    expect(createAutoStart(app).set(true).ok).toBe(false)
  })
})
