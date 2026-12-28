import { useState } from 'react'
import type { ImportReport, Result } from '../../../shared/types'

interface Outcome {
  readonly failed: boolean
  readonly text: string
}

const imported = ({ imported, failed }: ImportReport): string =>
  failed.length === 0
    ? `${imported}개를 가져왔습니다.`
    : `${imported}개를 가져왔고 ${failed.length}개는 건너뛰었습니다.`

/** 사이트 목록을 파일로 저장하고 불러온다. 계정은 다루지 않는다. */
export function SiteListSetting() {
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  /** 파일 고르기를 취소하면 아무것도 알리지 않는다. */
  function run<T>(task: () => Promise<Result<T | null>>, message: (value: T) => string): void {
    setBusy(true)
    setOutcome(null)
    task()
      .then(
        (result) => {
          if (!result.ok) setOutcome({ failed: true, text: result.reason })
          else if (result.value !== null) setOutcome({ failed: false, text: message(result.value) })
        },
        () => setOutcome({ failed: true, text: '요청을 처리하지 못했습니다. 다시 시도하세요.' })
      )
      .finally(() => setBusy(false))
  }
  return (
    <section className="setting">
      <h3>사이트 목록</h3>
      <p>등록한 사이트를 파일로 저장하거나 불러옵니다. 저장한 계정과 비밀번호는 넣지 않습니다.</p>
      <div className="setting-actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => run(() => window.hub.exportSites(), (count) => `${count}개를 저장했습니다.`)}
        >
          내보내기
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => run(() => window.hub.importSites(), imported)}
        >
          가져오기
        </button>
      </div>
      {outcome && <p role={outcome.failed ? 'alert' : 'status'}>{outcome.text}</p>}
    </section>
  )
}
