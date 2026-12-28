import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureName, createCaptureOutput, readPng } from './capture'

const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2])
const png = `data:image/png;base64,${bytes.toString('base64')}`
const now = (): Date => new Date(2026, 11, 4, 9, 5, 7)
let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hub-capture-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('캡처 내보내기', () => {
  it('PNG가 아닌 값은 받지 않는다', () => {
    expect(readPng(png)).toEqual(bytes)
    expect(readPng('data:image/png;base64,PHNjcmlwdD4=')).toBeNull()
    expect(readPng('file:///c:/x.png')).toBeNull()
  })

  it('파일 이름에 날짜와 시각을 넣는다', () => {
    expect(captureName(now())).toBe('화면 캡처 2026-12-04 090507.png')
  })

  it('복사하고, 실패하면 이유를 알린다', async () => {
    const copyImage = vi.fn(async () => undefined)
    const output = createCaptureOutput({ copyImage, askSavePath: async () => null, now })
    expect(await output.copy(png)).toEqual({ ok: true, value: true })
    expect(copyImage).toHaveBeenCalledWith(bytes)
    copyImage.mockRejectedValueOnce(new Error('잠김'))
    expect(await output.copy(png)).toMatchObject({ ok: false })
  })

  it('고른 곳에 저장하고, 취소하면 저장하지 않는다', async () => {
    const path = join(dir, 'a.png')
    const askSavePath = vi.fn<(name: string) => Promise<string | null>>(async () => path)
    const output = createCaptureOutput({ copyImage: async () => undefined, askSavePath, now })
    expect(await output.save(png)).toEqual({ ok: true, value: true })
    expect(await readFile(path)).toEqual(bytes)
    askSavePath.mockResolvedValueOnce(null)
    expect(await output.save(png)).toEqual({ ok: true, value: false })
    askSavePath.mockResolvedValueOnce(join(dir, 'missing', 'a.png'))
    expect(await output.save(png)).toMatchObject({ ok: false })
  })
})
