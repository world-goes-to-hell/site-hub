import { join } from 'node:path'
import { EMPTY_SESSION, parseSession, type TabSession } from '../../shared/tab-session'
import type { Cipher } from './crypto'
import { readJson, writeJson } from './json-file'
import { isRecord } from './list-file'

const SAVE_DELAY_MS = 500

export interface SessionStore {
  /** 지난번에 열어 둔 탭. */
  readonly last: TabSession
  /** 탭이 바뀔 때마다 부른다. 잠시 모았다가 쓴다. */
  save(session: TabSession): void
  /** 앱을 끝내며 탭을 하나씩 닫는 동안에는 적지 않는다. */
  freeze(): void
  /** 끝내기를 취소했다. 그동안 바뀐 탭을 적는다. */
  resume(): void
  flush(): Promise<void>
}

interface SealedFile {
  readonly sealed: string | null
}

const parseSealed = (raw: unknown): SealedFile => ({
  sealed: isRecord(raw) && typeof raw.sealed === 'string' ? raw.sealed : null
})

async function readSession(path: string, cipher: Cipher): Promise<TabSession> {
  try {
    const { sealed } = (await readJson<SealedFile>(path, { sealed: null }, parseSealed)).data
    if (sealed === null) return EMPTY_SESSION
    return parseSession(JSON.parse((await cipher.decrypt(sealed)).plain)) ?? EMPTY_SESSION
  } catch {
    return EMPTY_SESSION
  }
}

/**
 * 잃어도 되는 값이라, 읽거나 쓰지 못해도 알리지 않는다.
 * 주소에 로그인 토큰이 들어 있을 수 있어 암호화한다. 암호화할 수 없으면 적지 않는다.
 */
export async function createSessionStore(dir: string, cipher: Cipher): Promise<SessionStore> {
  const path = join(dir, 'session.json')
  const last = await readSession(path, cipher)
  let written = JSON.stringify(last)
  let waiting: TabSession | null = null
  let timer: NodeJS.Timeout | null = null
  let frozen = false
  /** 멈춘 동안 마지막으로 받은 탭. */
  let missed: TabSession | null = null
  let tail: Promise<void> = Promise.resolve()

  const flush = (): Promise<void> => {
    if (timer) clearTimeout(timer)
    timer = null
    const next = waiting
    waiting = null
    if (next && JSON.stringify(next) !== written) {
      const plain = JSON.stringify(next)
      written = plain
      tail = tail
        .then(async () => writeJson(path, { sealed: await cipher.encrypt(plain) }))
        .catch(() => undefined)
    }
    return tail
  }

  const save = (session: TabSession): void => {
    if (frozen) {
      missed = session
      return
    }
    waiting = session
    timer ??= setTimeout(() => void flush(), SAVE_DELAY_MS)
  }

  return {
    last,
    save,
    freeze() {
      frozen = true
    },
    resume() {
      frozen = false
      if (missed) save(missed)
      missed = null
    },
    flush
  }
}
