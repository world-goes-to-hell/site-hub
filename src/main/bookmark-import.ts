import { NEW_SITE_DEFAULTS } from '../shared/site-rules'
import type {
  Bookmark,
  BookmarkList,
  ImportFailure,
  ImportReport,
  ImportTarget,
  Result
} from '../shared/types'
import { addressKey, readChromeBookmarks, type ChromeBookmarks } from './bookmarks'
import type { SiteStore } from './store/site-store'

export interface BookmarkImportDeps {
  readonly localAppData: string
  readonly sites: Pick<SiteStore, 'list' | 'create'>
  /** 사이트를 바꾸는 다른 작업과 겹치지 않게 실행한다. SiteService.inOrder다. */
  inOrder<T>(task: () => Promise<T>): Promise<T>
}

export interface BookmarkImporter {
  list(): Promise<Result<BookmarkList>>
  /** 화면이 보낸 주소 중 지금 북마크에 있는 것만 등록한다. 이름도 북마크에서 읽는다. */
  importUrls(urls: readonly string[], target: ImportTarget): Promise<Result<ImportReport>>
}

/** 찾지 못한 주소를 화면에 보여 줄 때의 길이. */
const SHOWN_URL = 100

async function read(localAppData: string): Promise<Result<ChromeBookmarks>> {
  try {
    return { ok: true, value: await readChromeBookmarks(localAppData) }
  } catch {
    return { ok: false, reason: 'Chrome 북마크 파일을 읽지 못했습니다.' }
  }
}

/** 등록하지 못하면 이유를 돌려준다. */
async function register(
  bookmark: Bookmark,
  target: ImportTarget,
  sites: BookmarkImportDeps['sites']
): Promise<string | null> {
  const key = addressKey(bookmark.url)
  if (sites.list().some((site) => addressKey(site.url) === key)) return '이미 등록된 주소입니다.'
  const { name, url } = bookmark
  const { project, env } = target
  const saved = await sites.create({ ...NEW_SITE_DEFAULTS, name, url, project, env })
  return saved.ok ? null : saved.reason
}

async function registerAll(
  urls: readonly string[],
  bookmarks: readonly Bookmark[],
  target: ImportTarget,
  sites: BookmarkImportDeps['sites']
): Promise<ImportReport> {
  const known = new Map(bookmarks.map((bookmark) => [addressKey(bookmark.url), bookmark]))
  const picked = new Map(urls.map((url) => [addressKey(url), url]))
  let imported = 0
  let failed: readonly ImportFailure[] = []
  // 하나씩 저장한다. 앞에서 등록한 것이 뒤의 중복 검사에 반영되어야 한다.
  for (const [key, url] of picked) {
    const bookmark = known.get(key)
    const reason = bookmark
      ? await register(bookmark, target, sites)
      : 'Chrome 북마크에서 찾을 수 없습니다.'
    if (reason === null) imported += 1
    else failed = [...failed, { name: bookmark?.name ?? url.slice(0, SHOWN_URL), reason }]
  }
  return { imported, failed }
}

export function createBookmarkImporter(deps: BookmarkImportDeps): BookmarkImporter {
  const { localAppData, sites } = deps
  return {
    async list() {
      const found = await read(localAppData)
      if (!found.ok) return found
      const envs = new Map(sites.list().map((site) => [addressKey(site.url), site.env]))
      const items = found.value.bookmarks.map((bookmark) => ({
        ...bookmark,
        registered: envs.get(addressKey(bookmark.url)) ?? null
      }))
      return { ok: true, value: { items, unreadable: found.value.unreadable } }
    },

    async importUrls(urls, target) {
      if (urls.length === 0) return { ok: false, reason: '가져올 항목을 고르세요.' }
      const found = await read(localAppData)
      if (!found.ok) return found
      const { bookmarks } = found.value
      const report = await deps.inOrder(() => registerAll(urls, bookmarks, target, sites))
      return { ok: true, value: report }
    }
  }
}
