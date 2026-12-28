import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { readJson, writeJson } from './json-file'

let dir: string
let p: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hub-json-'))
  p = join(dir, 'data.json')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const numbers = (raw: unknown): number[] | null =>
  Array.isArray(raw) && raw.every((n) => typeof n === 'number') ? raw : null

describe('readJson', () => {
  test('파일이 없으면 fallback을 돌려준다', async () => {
    expect(await readJson(p, [1])).toEqual({ data: [1], recoveredFrom: null })
  })

  test('정상 파일은 내용을 돌려준다', async () => {
    await writeFile(p, '[2,3]')
    expect(await readJson(p, [], numbers)).toEqual({ data: [2, 3], recoveredFrom: null })
  })

  test('BOM이 붙은 파일도 읽는다', async () => {
    await writeFile(p, '\uFEFF[4]')
    expect((await readJson(p, [])).data).toEqual([4])
  })

  test('깨진 파일은 .bak으로 보존하고 fallback을 돌려준다', async () => {
    await writeFile(p, '{broken')
    const r = await readJson(p, [])
    expect(r.data).toEqual([])
    expect(r.recoveredFrom).toBe(`${p}.bak`)
    expect(await readFile(r.recoveredFrom!, 'utf8')).toBe('{broken')
  })

  test('형식이 다른 파일도 깨진 파일로 본다', async () => {
    await writeFile(p, '{"a":1}')
    const r = await readJson(p, [], numbers)
    expect(r.data).toEqual([])
    expect(await readFile(r.recoveredFrom!, 'utf8')).toBe('{"a":1}')
  })

  test('먼저 만든 .bak을 덮어쓰지 않는다', async () => {
    await writeFile(p, '{first')
    const first = await readJson(p, [])
    await writeFile(p, '{second')
    const second = await readJson(p, [])
    expect(second.recoveredFrom).not.toBe(first.recoveredFrom)
    expect(await readFile(first.recoveredFrom!, 'utf8')).toBe('{first')
    expect(await readFile(second.recoveredFrom!, 'utf8')).toBe('{second')
  })

  test('읽을 수 없는 경로는 빈 값으로 넘기지 않고 실패한다', async () => {
    await mkdir(p)
    await expect(readJson(p, [])).rejects.toThrow()
  })
})

describe('writeJson', () => {
  test('폴더가 없으면 만들고 저장한다', async () => {
    const nested = join(dir, 'a', 'data.json')
    await writeJson(nested, [1])
    expect((await readJson(nested, [])).data).toEqual([1])
  })

  test('임시 파일을 남기지 않는다', async () => {
    await writeJson(p, [1])
    await writeJson(p, [2])
    expect(await readdir(dir)).toEqual(['data.json'])
  })

  test('바꿔 넣지 못하면 임시 파일을 지우고 실패한다', async () => {
    await mkdir(p)
    await expect(writeJson(p, [1])).rejects.toThrow()
    expect(await readdir(dir)).toEqual(['data.json'])
  })
})
