import { readFile, stat, writeFile } from 'node:fs/promises'
import type { ImportFailure, ImportReport, Result, Site, SiteInput } from '../shared/types'
import { screenEnv } from '../shared/url-match'
import { addressKey } from './bookmarks'
import { fail, isRecord } from './store/list-file'
import { parseSiteInput, type SiteStore } from './store/site-store'

/** 파일은 바깥에서 온 값이므로 크기와 개수를 막는다. */
const MAX_BYTES = 1_000_000
const MAX_SITES = 500
/** 앱을 켤 때 화면이 한꺼번에 너무 많이 열리지 않게 한다. */
const MAX_AUTO_OPEN = 10
/** 알림에 보여 줄 이름의 길이. */
const SHOWN_NAME = 100
const HEADER = { app: 'Site.Hub', version: 1 } as const

const HIDES_PROD = '운영 화면의 경고가 사라지는 항목입니다. 필요하면 직접 등록하세요.'
const NOT_SITE_LIST = 'Site.Hub에서 내보낸 사이트 목록 파일이 아닙니다.'
const NOT_READ = '파일을 읽지 못했습니다.'
const NOT_WRITTEN = '파일을 저장하지 못했습니다.'
const TOO_LARGE = `파일이 너무 큽니다. 사이트는 ${MAX_SITES}개까지 가져올 수 있습니다.`

export interface SiteListDeps {
  readonly sites: Pick<SiteStore, 'list' | 'create'>
  /** 사이트를 바꾸는 다른 작업과 겹치지 않게 실행한다. SiteService.inOrder다. */
  inOrder<T>(task: () => Promise<T>): Promise<T>
  /** 사용자가 취소하면 null이다. */
  askSavePath(): Promise<string | null>
  askOpenPath(): Promise<string | null>
}

export interface SiteListTransfer {
  /** 저장한 사이트 수. 취소하면 null이다. */
  exportList(): Promise<Result<number | null>>
  importList(): Promise<Result<ImportReport | null>>
}

/** 적을 속성을 하나씩 고른다. 계정은 다른 파일에 있고 여기에서 읽지 않는다. */
function toEntry(site: Site): SiteInput {
  const { name, url, scope, project, env, color, favorite, autoOpen, notify } = site
  return { name, url, scope, project, env, color, favorite, autoOpen, notify }
}

async function readEntries(path: string): Promise<Result<readonly unknown[]>> {
  let text: string
  try {
    if ((await stat(path)).size > MAX_BYTES) return fail(TOO_LARGE)
    text = await readFile(path, 'utf8')
  } catch {
    return fail(NOT_READ)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return fail(NOT_SITE_LIST)
  }
  if (!isRecord(raw) || raw.app !== HEADER.app || raw.version !== HEADER.version) {
    return fail(NOT_SITE_LIST)
  }
  if (!Array.isArray(raw.sites)) return fail(NOT_SITE_LIST)
  return raw.sites.length > MAX_SITES ? fail(TOO_LARGE) : { ok: true, value: raw.sites }
}

const identity = ({ url, project, env }: SiteInput): string =>
  JSON.stringify([addressKey(url), project, env])

/** 이미 있는 운영 사이트의 화면이 이 항목 때문에 운영이 아니게 되는지 본다. */
function hidesProd(input: SiteInput, before: readonly Site[]): boolean {
  if (screenEnv(input.url, null, before) !== 'prod') return false
  const added = { ...input, id: 'candidate', order: before.length }
  return screenEnv(input.url, null, [...before, added]) !== 'prod'
}

function nameOf(entry: unknown): string {
  const name = isRecord(entry) && typeof entry.name === 'string' ? entry.name.trim() : ''
  return name ? name.slice(0, SHOWN_NAME) : '이름 없는 항목'
}

async function addAll(
  entries: readonly unknown[],
  sites: SiteListDeps['sites']
): Promise<ImportReport> {
  // 가져오기 전에 있던 것과만 비교한다. 파일 안의 항목은 내보낸 그대로 되살린다.
  const before = sites.list()
  let imported = 0
  let autoOpened = 0
  let failed: readonly ImportFailure[] = []
  // 하나씩 저장해야 파일의 순서가 유지된다.
  for (const entry of entries) {
    const parsed = parseSiteInput(entry)
    const reason = parsed.ok ? refusal(parsed.value, before) : parsed.reason
    const saved =
      parsed.ok && reason === null
        ? await sites.create({
            ...parsed.value,
            autoOpen: parsed.value.autoOpen && autoOpened < MAX_AUTO_OPEN
          })
        : null
    if (saved?.ok) {
      imported += 1
      if (saved.value.autoOpen) autoOpened += 1
    } else {
      failed = [...failed, { name: nameOf(entry), reason: reason ?? saved?.reason ?? NOT_WRITTEN }]
    }
  }
  return { imported, failed }
}

/** 넣지 않을 항목이면 이유를 돌려준다. */
function refusal(input: SiteInput, before: readonly Site[]): string | null {
  if (before.some((site) => identity(site) === identity(input))) return '이미 등록된 주소입니다.'
  return hidesProd(input, before) ? HIDES_PROD : null
}

export function createSiteListTransfer(deps: SiteListDeps): SiteListTransfer {
  return {
    async exportList() {
      const path = await deps.askSavePath()
      if (path === null) return { ok: true, value: null }
      const entries = deps.sites.list().map(toEntry)
      try {
        await writeFile(path, `${JSON.stringify({ ...HEADER, sites: entries }, null, 2)}\n`, 'utf8')
      } catch {
        return fail(NOT_WRITTEN)
      }
      return { ok: true, value: entries.length }
    },

    async importList() {
      const path = await deps.askOpenPath()
      if (path === null) return { ok: true, value: null }
      const entries = await readEntries(path)
      if (!entries.ok) return entries
      const report = await deps.inOrder(() => addAll(entries.value, deps.sites))
      return { ok: true, value: report }
    }
  }
}
