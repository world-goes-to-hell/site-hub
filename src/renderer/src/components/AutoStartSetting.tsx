import { useEffect, useState } from 'react'
import type { AutoStartStatus } from '../../../shared/ipc-shell'

const FAILED = '요청을 처리하지 못했습니다. 다시 시도하세요.'

export function AutoStartSetting() {
  const [status, setStatus] = useState<AutoStartStatus | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    window.hub.getAutoStart().then(
      (first) => live && setStatus(first),
      () => live && setFailure(FAILED)
    )
    return () => {
      live = false
    }
  }, [])
  const change = (enabled: boolean): void => {
    setFailure(null)
    window.hub.setAutoStart(enabled).then(
      (result) => (result.ok ? setStatus(result.value) : setFailure(result.reason)),
      () => setFailure(FAILED)
    )
  }
  return (
    <section className="setting">
      <h3>시작</h3>
      <label className="setting-check">
        <input
          type="checkbox"
          checked={status?.enabled ?? false}
          disabled={!status?.supported}
          onChange={(event) => change(event.target.checked)}
        />
        PC를 켤 때 Site.Hub 실행
      </label>
      {status && !status.supported && <p>설치한 앱에서만 켤 수 있습니다.</p>}
      {failure && <p role="alert">{failure}</p>}
    </section>
  )
}
