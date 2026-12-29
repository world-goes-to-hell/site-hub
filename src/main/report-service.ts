import { reportText } from '../shared/report-text'
import type { Env, Result, Site } from '../shared/types'
import { matchSite } from '../shared/url-match'
import type { PageProblems } from './views/page-log'

/** 제보에 담는 보고 있는 화면. */
export interface ReportTab {
  readonly siteId: string | null
  readonly url: string
  readonly screenEnv: Env
}

export interface ReportServiceDeps {
  sites(): readonly Site[]
  activeTab(): ReportTab | null
  /** 보고 있는 화면에서 모은 것. */
  problems(): PageProblems
  write(text: string): Promise<void>
  version(): string
  now(): Date
}

export interface ReportService {
  /** 보고 있는 화면의 제보 글. 가릴 것을 가린 뒤의 글이다. */
  build(): Result<string>
  /** 화면에서 보낸 글을 클립보드에 쓴다. */
  copy(text: unknown): Promise<Result<boolean>>
}

const COPY_LIMIT = 100_000
const ENV_NAME: Readonly<Record<Env, string>> = { dev: '개발', prod: '운영', common: '공통' }
const NOT_COPIED = '글을 클립보드에 복사하지 못했습니다.'

/** 보고 있는 주소의 사이트를 먼저 본다. 탭의 사이트와 다른 화면에 가 있을 수 있다. */
function siteName({ siteId, url }: ReportTab, sites: readonly Site[]): string {
  const site =
    matchSite(url, sites, siteId ?? undefined) ?? sites.find((each) => each.id === siteId)
  if (!site) return '등록하지 않은 사이트'
  return site.project ? `${site.project} ${site.name}` : site.name
}

export function createReportService(deps: ReportServiceDeps): ReportService {
  return {
    build() {
      const tab = deps.activeTab()
      if (!tab) return { ok: false, reason: '사이트를 연 뒤 다시 시도하세요.' }
      const value = reportText({
        ...deps.problems(),
        site: siteName(tab, deps.sites()),
        env: ENV_NAME[tab.screenEnv],
        url: tab.url,
        time: deps.now(),
        version: deps.version()
      })
      return { ok: true, value }
    },
    async copy(text) {
      if (typeof text !== 'string' || text.trim() === '' || text.length > COPY_LIMIT) {
        return { ok: false, reason: NOT_COPIED }
      }
      try {
        await deps.write(text)
        return { ok: true, value: true }
      } catch {
        return { ok: false, reason: NOT_COPIED }
      }
    }
  }
}
