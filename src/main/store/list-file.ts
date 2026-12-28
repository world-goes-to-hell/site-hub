import type { Result } from '../../shared/types'
import { readJson, writeJson } from './json-file'

export interface Change<T, R> {
  /** 없으면 파일을 쓰지 않는다. */
  readonly items?: readonly T[]
  readonly result: R
}

export interface ListFile<T> {
  /** 손상된 파일을 보존한 경로. 정상이면 null. */
  readonly recoveredFrom: string | null
  items(): readonly T[]
  /** 변경은 한 번에 하나씩 적용하고, 파일에 쓴 뒤에만 목록에 반영한다. */
  change<R>(apply: (items: readonly T[]) => Change<T, R> | Promise<Change<T, R>>): Promise<R>
}

export function fail<T>(reason: string): Result<T> {
  return { ok: false, reason }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/** 항목 하나라도 형식이 다르거나 id가 겹치면 파일 전체를 손상으로 본다. */
function parseList<T extends { readonly id: string }>(
  raw: unknown,
  parseItem: (item: unknown) => T | null
): readonly T[] | null {
  if (!Array.isArray(raw)) return null
  const items = raw.map(parseItem)
  if (!items.every((item): item is T => item !== null)) return null
  return new Set(items.map((item) => item.id)).size === items.length ? items : null
}

export async function openListFile<T extends { readonly id: string }>(
  path: string,
  parseItem: (item: unknown) => T | null
): Promise<ListFile<T>> {
  const loaded = await readJson<readonly T[]>(path, [], (raw) => parseList(raw, parseItem))
  let current = loaded.data
  let tail: Promise<unknown> = Promise.resolve()

  return {
    recoveredFrom: loaded.recoveredFrom,
    items: () => current,
    change(apply) {
      const done = tail.then(async () => {
        const { items, result } = await apply(current)
        if (items) {
          await writeJson(path, items)
          current = items
        }
        return result
      })
      tail = done.catch(() => undefined)
      return done
    }
  }
}
