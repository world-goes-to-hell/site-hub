import { useEffect, useState } from 'react'
import { ALERT_SECONDS, type AlertSettings } from '../../../shared/alerts'

const FAILED = '알림 설정을 저장하지 못했습니다. 다시 시도하세요.'

type Flag = 'enabled' | 'showBody' | 'sound' | 'keepInTray'

export function AlertSetting() {
  const [saved, setSaved] = useState<AlertSettings | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    window.hub.getAlerts().then(
      (first) => live && setSaved(first),
      () => live && setFailure(FAILED)
    )
    return () => {
      live = false
    }
  }, [])
  const change = (part: Partial<AlertSettings>): void => {
    if (!saved) return
    const next = { ...saved, ...part }
    setFailure(null)
    setSaved(next)
    window.hub.setAlerts(next).catch(() => {
      setSaved(saved)
      setFailure(FAILED)
    })
  }
  const check = (name: Flag, label: string) => (
    <label className="setting-check">
      <input
        type="checkbox"
        checked={saved?.[name] ?? false}
        disabled={!saved || ((name === 'showBody' || name === 'sound') && !saved.enabled)}
        onChange={(event) => change({ [name]: event.target.checked })}
      />
      {label}
    </label>
  )
  return (
    <section className="setting">
      <h3>알림 창</h3>
      <p>
        새 메시지를 화면 오른쪽 아래에 띄웁니다. 메시지를 넘겨주는 사이트에서만 동작하며, 내용은
        저장하지 않습니다.
      </p>
      {check('enabled', '알림 창 띄우기')}
      {check('showBody', '메시지 내용 보이기')}
      {check('sound', '알림음 내기')}
      {check('keepInTray', '창을 닫아도 끝내지 않고 알림 받기')}
      <div className="setting-row">
        <label htmlFor="alert-seconds">알림을 보이는 시간</label>
        <select
          id="alert-seconds"
          className="setting-short"
          value={saved?.seconds ?? ''}
          disabled={!saved?.enabled}
          onChange={(event) => change({ seconds: Number(event.target.value) })}
        >
          {ALERT_SECONDS.map((seconds) => (
            <option key={seconds} value={seconds}>
              {seconds === 0 ? '닫을 때까지' : `${seconds}초`}
            </option>
          ))}
        </select>
      </div>
      <div className="setting-row">
        <span>지금 설정으로 어떻게 보이는지 확인합니다.</span>
        <button
          type="button"
          className="secondary"
          onClick={() => void window.hub.previewAlert().catch(() => setFailure(FAILED))}
        >
          미리 보기
        </button>
      </div>
      {failure && <p role="alert">{failure}</p>}
    </section>
  )
}
