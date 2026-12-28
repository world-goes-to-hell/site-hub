// Chrome 북마크 읽기. 북마크 파일(Bookmarks, AccountBookmarks)만 연다.
// 저장한 비밀번호(Login Data), 쿠키 같은 다른 파일은 열지 않는다.
import { readdir, readFile, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { NEW_SITE_DEFAULTS, validateSiteInput } from '../shared/site-rules'
import type { Bookmark } from '../shared/types'
import { parseWebUrl } from '../shared/url-match'
import { isRecord } from './store/list-file'

export interface ChromeBookmarks {
  readonly bookmarks: readonly Bookmark[]
  /** 있지만 읽지 못한 북마크 파일의 수. */
  readonly unreadable: number
}

/** 북마크 파일의 내용은 믿지 않는다. 넘는 것은 버리거나 줄인다. */
const LIMITS = {
  fileBytes: 20 * 1024 * 1024,
  depth: 32,
  items: 10_000,
  name: 100,
  folder: 200,
  url: 2048
} as const

const PROFILE_DIR = /^(Default|Profile \d+)$/
const BOOKMARK_FILES = ['Bookmarks', 'AccountBookmarks'] as const
const CONTROL = /\p{Cc}/u
/** 줄바꿈 같은 제어 문자와, 글자 순서를 뒤집어 다르게 보이게 하는 문자. */
const UNPRINTABLE = /[\p{Cc}\u202A-\u202E\u2066-\u2069]+/gu

/** 같은 화면을 가리키는 주소인지 견주는 값. host 표기, 기본 port, 끝의 '/'는 무시한다. */
export function addressKey(url: string): string {
  const parsed = parseWebUrl(url)
  if (!parsed) return url
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}${parsed.hash}`
}

function label(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return ''
  const flat = raw.slice(0, max * 4).replace(UNPRINTABLE, ' ').trim()
  return [...flat].slice(0, max).join('').trim()
}

/** 사이트를 직접 추가할 때의 규칙을 통과하는 것만 담는다. */
function toBookmark(raw: Record<string, unknown>, folder: string): Bookmark[] {
  if (typeof raw.url !== 'string' || raw.url.length > LIMITS.url) return []
  const url = raw.url.trim()
  if (CONTROL.test(url)) return []
  const name = label(raw.name, LIMITS.name) || label(parseWebUrl(url)?.hostname, LIMITS.name)
  const input = { ...NEW_SITE_DEFAULTS, name, url, project: null, env: 'common' as const }
  const checked = validateSiteInput(input)
  return checked.ok ? [{ name: checked.value.name, url: checked.value.url, folder }] : []
}

function walk(node: unknown, trail: readonly string[], depth: number): Bookmark[] {
  if (!isRecord(node) || depth > LIMITS.depth) return []
  if (node.type === 'url') return toBookmark(node, label(trail.join(' / '), LIMITS.folder))
  if (node.type !== 'folder' || !Array.isArray(node.children)) return []
  const name = label(node.name, LIMITS.name)
  const inside = name ? [...trail, name] : trail
  return node.children.flatMap((child) => walk(child, inside, depth + 1))
}

/** 같은 주소는 처음 것만 남긴다. */
function uniqueByAddress(items: readonly Bookmark[]): Bookmark[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = addressKey(item.url)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function parseChromeBookmarks(json: unknown): Bookmark[] {
  if (!isRecord(json) || !isRecord(json.roots)) return []
  const found = Object.values(json.roots).flatMap((root) => walk(root, [], 0))
  return uniqueByAddress(found).slice(0, LIMITS.items)
}

/** Chrome이 없으면 빈 목록이다. 그 밖의 오류는 던진다. */
async function profileNames(userData: string): Promise<string[]> {
  try {
    const entries = await readdir(userData, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() && PROFILE_DIR.test(entry.name))
      .map((entry) => entry.name)
      .sort((x, y) => x.localeCompare(y, 'en', { numeric: true }))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return []
    throw error
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export async function findBookmarkFiles(localAppData: string): Promise<string[]> {
  if (!isAbsolute(localAppData)) return []
  const userData = join(localAppData, 'Google', 'Chrome', 'User Data')
  const profiles = await profileNames(userData)
  const candidates = profiles.flatMap((profile) =>
    BOOKMARK_FILES.map((file) => join(userData, profile, file))
  )
  const found = await Promise.all(candidates.map(isFile))
  return candidates.filter((_, index) => found[index])
}

/** 읽지 못하거나 너무 크면 null이다. */
async function readBookmarkFile(path: string): Promise<Bookmark[] | null> {
  try {
    if ((await stat(path)).size > LIMITS.fileBytes) return null
    const text = await readFile(path, 'utf8')
    return parseChromeBookmarks(JSON.parse(text.replace(/^\uFEFF/, '')))
  } catch {
    return null
  }
}

export async function readChromeBookmarks(localAppData: string): Promise<ChromeBookmarks> {
  const files = await findBookmarkFiles(localAppData)
  const read = await Promise.all(files.map(readBookmarkFile))
  const found = read.flatMap((items) => items ?? [])
  return {
    bookmarks: uniqueByAddress(found).slice(0, LIMITS.items),
    unreadable: read.filter((items) => items === null).length
  }
}
