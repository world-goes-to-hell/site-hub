import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { validateSiteInput } from '../../shared/site-rules'
import type { Env, IconColor, Result, Site, SiteInput } from '../../shared/types'
import { fail, isFilled, isRecord, openListFile, type Change } from './list-file'

export interface SiteStore {
  readonly recoveredFrom: string | null
  list(): Site[]
  create(input: SiteInput): Promise<Result<Site>>
  update(id: string, input: SiteInput): Promise<Result<Site>>
  remove(id: string): Promise<void>
  /** 적은 id를 그 순서로 앞에 두고, 빠진 항목은 기존 순서대로 뒤에 둔다. */
  reorder(ids: string[]): Promise<void>
}

const INVALID = '사이트 정보가 올바르지 않습니다.'
const NOT_SAVED = '사이트 파일을 저장하지 못했습니다.'
const ENVS: Record<Env, true> = { dev: true, prod: true, common: true }
const COLORS: Record<IconColor, true> = {
  navy: true,
  blue: true,
  teal: true,
  green: true,
  orange: true,
  purple: true,
  red: true,
  gray: true
}

function isKeyOf<K extends string>(table: Record<K, true>, value: unknown): value is K {
  return typeof value === 'string' && Object.hasOwn(table, value)
}

/** renderer나 파일에서 온 값을 검사하고, 아는 속성만 담은 새 객체를 만든다. */
export function parseSiteInput(raw: unknown): Result<SiteInput> {
  if (!isRecord(raw)) return fail(INVALID)
  const { name, url, scope, project, env, color, favorite, autoOpen, notify } = raw
  if (typeof name !== 'string' || typeof url !== 'string' || typeof scope !== 'string') {
    return fail(INVALID)
  }
  if (project !== null && typeof project !== 'string') return fail(INVALID)
  if (!isKeyOf(ENVS, env)) return fail('환경은 개발, 운영, 공통 중에서 고르세요.')
  if (!isKeyOf(COLORS, color)) return fail('아이콘 색을 목록에서 고르세요.')
  if (
    typeof favorite !== 'boolean' ||
    typeof autoOpen !== 'boolean' ||
    typeof notify !== 'boolean'
  ) {
    return fail('즐겨찾기, 자동 열기, 알림 받기 값이 올바르지 않습니다.')
  }
  const flags = { favorite, autoOpen, notify }
  return validateSiteInput({ name, url, scope, project, env, color, ...flags })
}

function parseSite(raw: unknown): Site | null {
  if (!isRecord(raw) || !isFilled(raw.id) || !Number.isFinite(raw.order)) return null
  const input = parseSiteInput(raw)
  return input.ok ? { ...input.value, id: raw.id, order: raw.order as number } : null
}

function byOrder(sites: readonly Site[]): Site[] {
  return [...sites].sort((x, y) => x.order - y.order)
}

function renumber(sites: readonly Site[]): Site[] {
  return sites.map((site, order) => ({ ...site, order }))
}

function arrange(sites: readonly Site[], ids: readonly string[]): Site[] {
  const listed = [...new Set(ids)].flatMap((id) => sites.filter((site) => site.id === id))
  const rest = byOrder(sites).filter((site) => !listed.includes(site))
  return renumber([...listed, ...rest])
}

function applyCreate(sites: readonly Site[], input: SiteInput): Change<Site, Result<Site>> {
  const order = Math.max(-1, ...sites.map((site) => site.order)) + 1
  const site: Site = { ...input, id: randomUUID(), order }
  return { items: [...sites, site], result: { ok: true, value: site } }
}

function applyUpdate(
  sites: readonly Site[],
  id: string,
  input: SiteInput
): Change<Site, Result<Site>> {
  const before = sites.find((site) => site.id === id)
  if (!before) return { result: fail('수정할 사이트를 찾을 수 없습니다.') }
  const site: Site = { ...input, id: before.id, order: before.order }
  const items = sites.map((other) => (other === before ? site : other))
  return { items, result: { ok: true, value: site } }
}

async function orNotSaved(saving: Promise<Result<Site>>): Promise<Result<Site>> {
  try {
    return await saving
  } catch {
    return fail(NOT_SAVED)
  }
}

export async function createSiteStore(dir: string): Promise<SiteStore> {
  const file = await openListFile(join(dir, 'sites.json'), parseSite)

  return {
    recoveredFrom: file.recoveredFrom,
    list: () => byOrder(file.items()),

    async create(input) {
      const parsed = parseSiteInput(input)
      if (!parsed.ok) return parsed
      return orNotSaved(file.change((sites) => applyCreate(sites, parsed.value)))
    },

    async update(id, input) {
      const parsed = parseSiteInput(input)
      if (!parsed.ok) return parsed
      return orNotSaved(file.change((sites) => applyUpdate(sites, id, parsed.value)))
    },

    remove: (id) =>
      file.change((sites) => {
        const rest = byOrder(sites).filter((site) => site.id !== id)
        return { items: renumber(rest), result: undefined }
      }),

    async reorder(ids) {
      if (!Array.isArray(ids)) return
      await file.change((sites) => ({ items: arrange(sites, ids), result: undefined }))
    }
  }
}
