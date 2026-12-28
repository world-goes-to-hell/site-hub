import { join } from 'node:path'
import type { Site } from '../../shared/types'
import { parseWebUrl } from '../../shared/url-match'
import { readJson, writeJson } from './json-file'
import { isRecord } from './list-file'

type IconSite = Pick<Site, 'id' | 'url'>

export interface IconStore {
  /** 사이트 id마다의 아이콘(data URL). 다른 서버로 옮긴 사이트의 옛 아이콘은 빠진다. */
  iconsFor(sites: readonly IconSite[]): Readonly<Record<string, string>>
  /** 바뀌었으면 true. keep에 없는 사이트의 아이콘은 버린다. */
  set(site: IconSite, icon: string, keep: readonly string[]): Promise<boolean>
}

interface Saved {
  readonly origin: string
  readonly icon: string
}

type Icons = Readonly<Record<string, Saved>>

const isSaved = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value['origin'] === 'string' &&
  typeof value['icon'] === 'string' &&
  value['icon'].startsWith('data:image/')

function parse(raw: unknown): Icons | null {
  return isRecord(raw) && Object.values(raw).every(isSaved) ? (raw as Icons) : null
}

const originOf = (url: string): string => parseWebUrl(url)?.origin ?? ''

/** 다시 받으면 되는 값이라, 손상되면 알리지 않고 비운다. */
export async function createIconStore(dir: string): Promise<IconStore> {
  const path = join(dir, 'icons.json')
  let current = (await readJson<Icons>(path, {}, parse)).data
  let tail: Promise<unknown> = Promise.resolve()

  return {
    iconsFor: (sites) =>
      Object.fromEntries(
        sites.flatMap(({ id, url }) => {
          const saved = current[id]
          return saved && saved.origin === originOf(url) ? [[id, saved.icon]] : []
        })
      ),
    set({ id, url }, icon, keep) {
      const done = tail.then(async () => {
        const origin = originOf(url)
        if (current[id]?.icon === icon && current[id]?.origin === origin) return false
        const kept = Object.entries(current).filter(([other]) => keep.includes(other))
        const next = { ...Object.fromEntries(kept), [id]: { origin, icon } }
        await writeJson(path, next)
        current = next
        return true
      })
      tail = done.catch(() => undefined)
      return done
    }
  }
}
