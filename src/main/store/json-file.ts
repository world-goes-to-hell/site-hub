import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

/** 읽은 값을 검사해 새 값으로 바꾼다. 형식이 다르면 null이다. */
export type Parser<T> = (raw: unknown) => T | null

function errorCode(error: unknown): unknown {
  return (error as NodeJS.ErrnoException | null)?.code
}

/** 파일이 없으면 null이다. 그 밖의 읽기 오류는 덮어쓰지 않도록 그대로 던진다. */
async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
}

function parseJson<T>(text: string, parse?: Parser<T>): { value: T } | null {
  try {
    const raw: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
    if (!parse) return { value: raw as T }
    const value = parse(raw)
    return value === null ? null : { value }
  } catch {
    return null
  }
}

/** 이미 있는 백업은 덮어쓰지 않고 번호를 붙인다. */
export async function preserve(path: string, attempt = 0): Promise<string> {
  const backup = attempt === 0 ? `${path}.bak` : `${path}.${attempt}.bak`
  try {
    await copyFile(path, backup, constants.COPYFILE_EXCL)
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return preserve(path, attempt + 1)
    throw error
  }
  await rm(path)
  return backup
}

export async function readJson<T>(
  path: string,
  fallback: T,
  parse?: Parser<T>
): Promise<{ data: T; recoveredFrom: string | null }> {
  const text = await readText(path)
  if (text === null) return { data: fallback, recoveredFrom: null }
  const parsed = parseJson(text, parse)
  if (parsed) return { data: parsed.value, recoveredFrom: null }
  return { data: fallback, recoveredFrom: await preserve(path) }
}

/** 백신이나 백업 프로그램이 파일을 잠깐 잡고 있을 때 Windows가 내는 오류. */
const LOCKED = new Set<unknown>(['EPERM', 'EACCES', 'EBUSY'])
const RETRY_DELAYS_MS = [20, 50, 100, 200]

async function replaceFile(from: string, to: string, attempt = 0): Promise<void> {
  try {
    await rename(from, to)
  } catch (error) {
    if (!LOCKED.has(errorCode(error)) || attempt >= RETRY_DELAYS_MS.length) throw error
    await sleep(RETRY_DELAYS_MS[attempt])
    await replaceFile(from, to, attempt + 1)
  }
}

/** 임시 파일에 모두 쓴 뒤 바꿔 넣는다. 쓰는 도중에 꺼져도 기존 파일은 남는다. */
export async function writeJson(path: string, data: unknown): Promise<void> {
  const temp = `${path}.${randomUUID()}.tmp`
  await mkdir(dirname(path), { recursive: true })
  try {
    await writeFile(temp, JSON.stringify(data, null, 2), { encoding: 'utf8', flush: true })
    await replaceFile(temp, path)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}
