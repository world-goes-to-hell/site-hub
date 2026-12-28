import { mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { writeJson } from './json-file'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename) }
})

const renameMock = vi.mocked(rename)
let dir: string
let p: string

function failure(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hub-retry-'))
  p = join(dir, 'data.json')
  await writeFile(p, '"old"')
  renameMock.mockClear()
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test.each(['EPERM', 'EACCES', 'EBUSY'])('%s로 잠긴 파일은 잠시 뒤 다시 바꿔 넣는다', async (code) => {
  renameMock.mockRejectedValueOnce(failure(code)).mockRejectedValueOnce(failure(code))
  await writeJson(p, 'new')
  expect(renameMock).toHaveBeenCalledTimes(3)
  expect(await readFile(p, 'utf8')).toBe('"new"')
})

test('계속 잠겨 있으면 기존 파일을 남기고 실패한다', async () => {
  const actual = renameMock.getMockImplementation()
  renameMock.mockRejectedValue(failure('EBUSY'))
  try {
    await expect(writeJson(p, 'new')).rejects.toThrow('EBUSY')
  } finally {
    renameMock.mockImplementation(actual!)
  }
  expect(renameMock.mock.calls.length).toBeGreaterThan(1)
  expect(await readFile(p, 'utf8')).toBe('"old"')
  expect(await readdir(dir)).toEqual(['data.json'])
})

test('잠금이 아닌 오류는 다시 시도하지 않는다', async () => {
  renameMock.mockRejectedValueOnce(failure('ENOSPC'))
  await expect(writeJson(p, 'new')).rejects.toThrow('ENOSPC')
  expect(renameMock).toHaveBeenCalledTimes(1)
})
