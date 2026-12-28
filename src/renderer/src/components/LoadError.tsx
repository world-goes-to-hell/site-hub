import type { TabState } from '../../../shared/ipc-shell'
import type { Site } from '../../../shared/types'
import { siteFullName } from './labels'

interface LoadErrorProps {
  readonly tab: TabState
  readonly sites: readonly Site[]
  readonly message: string
  onRetry(): void
}

/** 열지 못했거나 멈춘 탭의 자리에 보인다. 그동안 main은 사이트 화면을 숨긴다. */
export function LoadError({ tab, sites, message, onRetry }: LoadErrorProps) {
  const site = sites.find(({ id }) => id === tab.siteId)
  return (
    <section className="home-empty load-error" aria-label="페이지 오류">
      <h2>{site ? siteFullName(site) : '등록하지 않은 주소'}</h2>
      <p>
        {message}
        <span>{tab.url}</span>
      </p>
      <button type="button" className="primary" onClick={onRetry}>
        다시 시도
      </button>
    </section>
  )
}
