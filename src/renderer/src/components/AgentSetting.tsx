import { useEffect, useState } from 'react'
import type { AgentStatus } from '../../../shared/ipc-shell'
import type { Result } from '../../../shared/types'

const FAILED = '요청을 처리하지 못했습니다. 다시 시도하세요.'

export function AgentSetting() {
  const [status, setStatus] = useState<AgentStatus | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    window.hub.getAgentStatus().then(
      (first) => live && setStatus(first),
      () => live && setMessage(FAILED)
    )
    return () => {
      live = false
    }
  }, [])
  const run = <T,>(request: Promise<Result<T>>, done: (value: T) => void): void => {
    setMessage(null)
    request.then(
      (result) => (result.ok ? done(result.value) : setMessage(result.reason)),
      () => setMessage(FAILED)
    )
  }
  return (
    <section className="setting">
      <h3>AI 조작</h3>
      <p>
        Claude Code가 별도 창에서 개발 사이트를 열어 기능을 테스트합니다. 운영 사이트는 읽기와
        캡처만 합니다. AI가 읽은 화면의 글자와 캡처는 연결한 AI 업체로 전송됩니다.
      </p>
      <label className="setting-check">
        <input
          type="checkbox"
          checked={status?.enabled ?? false}
          disabled={status === null}
          onChange={(event) => run(window.hub.setAgentControl(event.target.checked), setStatus)}
        />
        AI 조작 허용
      </label>
      {status?.enabled && (
        <>
          <div className="setting-row">
            <span>터미널에서 한 번 실행하면 Claude Code에 등록됩니다.</span>
            <button
              type="button"
              className="secondary"
              onClick={() =>
                run(window.hub.copyAgentCommand(), () => setMessage('등록 명령을 복사했습니다.'))
              }
            >
              등록 명령 복사
            </button>
          </div>
          <p>Site.Hub를 업데이트하면 연결이 끊깁니다. Claude Code에서 MCP를 다시 연결하세요.</p>
        </>
      )}
      {status?.stopped && (
        <div className="setting-row">
          <span>AI 조작을 중지했습니다.</span>
          <button
            type="button"
            className="secondary"
            onClick={() => run(window.hub.resumeAgent(), setStatus)}
          >
            다시 허용
          </button>
        </div>
      )}
      {message && <p role="alert">{message}</p>}
    </section>
  )
}
