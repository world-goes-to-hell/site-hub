import type { BookmarkEntry, ImportReport, ImportTarget, Result } from '../../shared/types'
import type { SiteForm } from './site-form'

/** 이름·주소·폴더의 일부로 찾는다. */
export function filterBookmarks(
  query: string,
  items: readonly BookmarkEntry[]
): readonly BookmarkEntry[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return items
  return items.filter(({ name, url, folder }) =>
    [name, url, folder].some((value) => value.toLowerCase().includes(needle))
  )
}

/** 사이트 추가 양식의 그룹과 환경만 쓴다. */
export function toImportTarget(form: SiteForm): Result<ImportTarget> {
  const project = form.group.trim() || null
  if (form.creatingGroup && project === null) {
    return { ok: false, reason: '새 그룹 이름을 입력하세요.' }
  }
  return { ok: true, value: { project, env: form.env } }
}

export function reportMessage({ imported, failed }: ImportReport): string {
  const summary = `${imported}개를 등록했고 ${failed.length}개는 등록하지 못했습니다.`
  return [summary, ...failed.map(({ name, reason }) => `${name}: ${reason}`)].join('\n')
}

/**
 * 다시 읽은 목록에서 고를 수 있는 것만 선택에 남긴다. 등록됐거나 북마크에서 사라진 항목이
 * 남으면 체크를 풀 방법이 없다.
 */
export function stillSelectable(
  selected: ReadonlySet<string>,
  items: readonly BookmarkEntry[]
): ReadonlySet<string> {
  const open = new Set(items.filter((item) => item.registered === null).map((item) => item.url))
  return new Set([...selected].filter((url) => open.has(url)))
}
