import { screenPathOf, screenUrl, type Screen } from '../shared/screens'
import type { Result, Site } from '../shared/types'
import { isRecord } from './store/list-file'
import type { ScreenStore } from './store/screen-store'

export interface ScreenServiceDeps {
  readonly store: Pick<ScreenStore, 'list' | 'save' | 'remove'>
  sites(): readonly Site[]
  tabs(): readonly {
    readonly siteId: string | null
    readonly url: string
    readonly fromPopup: boolean
    readonly account?: string
  }[]
  open(siteId: string, url?: string): Result<null>
  /** 목록이 바뀐 뒤에 부른다. */
  changed(): void
}

export interface ScreenService {
  /** 화면이 보낸 값이다. 형식과 그 사이트의 화면인지 확인한다. */
  save(request: unknown): Promise<Result<Screen>>
  remove(id: string): Promise<Result<null>>
  open(id: string): Result<null>
}

function fail<T>(reason: string): Result<T> {
  return { ok: false, reason }
}

const NOT_SAVABLE = '이 화면은 바로 가기로 저장할 수 없습니다.'
const GONE = '바로 가기를 열 수 없습니다.'

export function createScreenService(deps: ScreenServiceDeps): ScreenService {
  const { store } = deps
  const siteOf = (id: unknown): Site | undefined => deps.sites().find((site) => site.id === id)
  const announce = <T>(result: Result<T>): Result<T> => {
    if (result.ok) deps.changed()
    return result
  }

  return {
    async save(request) {
      if (!isRecord(request)) return fail(NOT_SAVABLE)
      const { siteId, url, name } = request
      const site = siteOf(siteId)
      const path = site && typeof url === 'string' ? screenPathOf(url, site) : null
      if (!site || path === null || typeof name !== 'string') return fail(NOT_SAVABLE)
      return announce(await store.save({ siteId: site.id, name, path }))
    },
    remove: async (id) => announce(await store.remove(id)),
    open(id) {
      const screen = store.list().find((each) => each.id === id)
      const site = screen && siteOf(screen.siteId)
      const url = site && screen ? screenUrl(site, screen.path) : null
      if (!site || url === null) return fail(GONE)
      // 이미 그 화면을 보여 주는 탭은 다시 불러오지 않는다. 적던 내용이 남는다.
      const tab = deps
        .tabs()
        .find((each) => each.siteId === site.id && !each.fromPopup && each.account === undefined)
      const shown = tab !== undefined && screenPathOf(tab.url, site) === screen.path
      return deps.open(site.id, shown ? undefined : url)
    }
  }
}
