import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { parseScreen, SCREEN_LIMITS, type Screen, type ScreenInput } from '../../shared/screens'
import type { Result } from '../../shared/types'
import type { Cipher } from './crypto'
import { preserve, readJson, writeJson } from './json-file'
import { fail, isRecord } from './list-file'

export interface ScreenStore {
  /** 읽지 못한 파일을 남겨 둔 경로. 정상이면 null. */
  readonly recoveredFrom: string | null
  list(): readonly Screen[]
  /** id가 없어도 같은 사이트의 같은 화면이면 그 바로 가기를 고친다. */
  save(input: ScreenInput): Promise<Result<Screen>>
  remove(id: string): Promise<Result<null>>
  removeSite(siteId: string): Promise<Result<null>>
}

interface SealedFile {
  readonly sealed: string | null
}

interface Loaded {
  readonly screens: readonly Screen[]
  readonly recoveredFrom: string | null
  /** 파일을 지금은 읽을 수 없어 덮어쓰면 안 된다. */
  readonly locked: boolean
}

const UNAVAILABLE = 'Windows 암호화를 사용할 수 없어 저장하지 않았습니다.'
const UNREADABLE = '바로 가기 파일을 읽지 못해 저장하지 않았습니다. 앱을 다시 켜 보세요.'
const NOT_SAVED = '바로 가기 파일을 저장하지 못했습니다.'
const INVALID = '이름을 입력하세요.'
const GONE = '고칠 바로 가기를 찾을 수 없습니다.'
const FULL = `바로 가기는 ${SCREEN_LIMITS.count}개까지 저장합니다.`

const LOCKED: Loaded = { screens: [], recoveredFrom: null, locked: true }

const parseSealed = (raw: unknown): SealedFile | null =>
  isRecord(raw) && typeof raw.sealed === 'string' ? { sealed: raw.sealed } : null

/** 하나라도 형식이 다르면 다음 저장이 그 항목을 지우지 않게 파일 전체를 손상으로 본다. */
function parseScreens(plain: string): readonly Screen[] {
  const raw: unknown = JSON.parse(plain)
  if (!Array.isArray(raw)) throw new TypeError('screens')
  return raw.map((item) => {
    const screen = parseScreen(item)
    if (!screen) throw new TypeError('screen')
    return screen
  })
}

/** 암호화를 쓸 수 없는 것과 파일이 망가진 것을 구분한다. 망가진 파일은 번호를 붙여 남긴다. */
async function load(path: string, cipher: Cipher): Promise<Loaded> {
  const file = await readJson<SealedFile>(path, { sealed: null }, parseSealed)
  const { sealed } = file.data
  if (sealed === null) return { screens: [], recoveredFrom: file.recoveredFrom, locked: false }
  try {
    if (!(await cipher.isAvailable())) return LOCKED
  } catch {
    return LOCKED
  }
  try {
    const { plain, stale } = await cipher.decrypt(sealed)
    const screens = parseScreens(plain)
    // 키가 바뀌었으면 다시 암호화한다. 실패하면 다음에 다시 시도한다.
    if (stale) {
      await writeJson(path, { sealed: await cipher.encrypt(plain) }).catch(() => undefined)
    }
    return { screens, recoveredFrom: null, locked: false }
  } catch {
    return preserve(path).then(
      (recoveredFrom) => ({ screens: [], recoveredFrom, locked: false }),
      () => LOCKED
    )
  }
}

/** 고친 뒤의 목록. 저장할 수 없으면 이유다. */
function applySave(
  screens: readonly Screen[],
  input: ScreenInput
): Result<{ screen: Screen; screens: readonly Screen[] }> {
  const before = screens.find((each) =>
    input.id === undefined
      ? each.siteId === input.siteId && each.path === input.path
      : each.id === input.id
  )
  if (input.id !== undefined && !before) return fail(GONE)
  const screen = parseScreen({ ...input, id: before?.id ?? randomUUID() })
  if (!screen) return fail(INVALID)
  if (!before && screens.length >= SCREEN_LIMITS.count) return fail(FULL)
  const next = before
    ? screens.map((each) => (each === before ? screen : each))
    : [...screens, screen]
  return { ok: true, value: { screen, screens: next } }
}

export async function createScreenStore(dir: string, cipher: Cipher): Promise<ScreenStore> {
  const path = join(dir, 'screens.json')
  const loaded = await load(path, cipher)
  let current = loaded.screens
  let tail: Promise<unknown> = Promise.resolve()

  /** 쓰기는 한 번에 하나씩이고, 파일에 쓴 뒤에만 목록에 반영한다. */
  const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
    const done = tail.then(task)
    tail = done.catch(() => undefined)
    return done
  }

  const write = async (next: readonly Screen[]): Promise<Result<null>> => {
    if (loaded.locked) return fail(UNREADABLE)
    try {
      if (!(await cipher.isAvailable())) return fail(UNAVAILABLE)
      await writeJson(path, { sealed: await cipher.encrypt(JSON.stringify(next)) })
    } catch {
      return fail(NOT_SAVED)
    }
    current = next
    return { ok: true, value: null }
  }

  const without = (keep: (screen: Screen) => boolean): Promise<Result<null>> =>
    inOrder(async () => {
      const next = current.filter(keep)
      return next.length === current.length ? { ok: true, value: null } : write(next)
    })

  return {
    recoveredFrom: loaded.recoveredFrom,
    list: () => current,
    save: (input) =>
      inOrder(async () => {
        const applied = applySave(current, input)
        if (!applied.ok) return applied
        const written = await write(applied.value.screens)
        return written.ok ? { ok: true, value: applied.value.screen } : written
      }),
    remove: (id) => without((screen) => screen.id !== id),
    removeSite: (siteId) => without((screen) => screen.siteId !== siteId)
  }
}
