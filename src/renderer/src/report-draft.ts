import type { Mark } from './capture-model'

/** 제보를 만든 화면과 때. */
export interface ReportOrigin {
  readonly tabId: string
  readonly url: string
  readonly at: number
}

const SAME_REPORT_MS = 10 * 60_000

/** 지금 화면의 제보로 보기 어려우면 true다. 사용자가 고르기 전에는 복사하지 않는다. */
export function isEarlierReport(
  origin: ReportOrigin,
  screen: { readonly tabId: string; readonly url: string },
  now: number
): boolean {
  if (origin.tabId !== screen.tabId || origin.url !== screen.url) return true
  return now - origin.at > SAME_REPORT_MS
}

/** 창을 닫아도 남기는 오류 제보. 채팅에 붙여넣고 돌아와 이어서 쓴다. */
export interface ReportDraft {
  /** 캡처한 화면. 화면이 열리지 않았으면 없다. */
  readonly source?: string
  readonly report: string
  readonly marks: readonly Mark[]
}
