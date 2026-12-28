import { writeFile } from 'node:fs/promises'
import type { Result } from '../shared/types'

export interface CaptureDeps {
  copyImage(png: Buffer): Promise<void>
  /** 저장할 곳을 묻는다. 취소하면 null이다. */
  askSavePath(name: string): Promise<string | null>
  now(): Date
}

export interface CaptureOutput {
  copy(dataUrl: string): Promise<Result<boolean>>
  /** 저장할 곳 고르기를 취소하면 false다. */
  save(dataUrl: string): Promise<Result<boolean>>
}

const PREFIX = 'data:image/png;base64,'
const PNG_MARK = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** 앱 화면이 보낸 값이 정말 PNG인지 본다. */
export function readPng(dataUrl: string): Buffer | null {
  if (!dataUrl.startsWith(PREFIX)) return null
  const bytes = Buffer.from(dataUrl.slice(PREFIX.length), 'base64')
  return bytes.subarray(0, PNG_MARK.length).equals(PNG_MARK) ? bytes : null
}

/** 예: 화면 캡처 2026-12-24 093005.png */
export function captureName(now: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-')
  return `화면 캡처 ${day} ${[now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join('')}.png`
}

export function createCaptureOutput(deps: CaptureDeps): CaptureOutput {
  const using = async (
    dataUrl: string,
    reason: string,
    task: (png: Buffer) => Promise<boolean>
  ): Promise<Result<boolean>> => {
    const png = readPng(dataUrl)
    if (!png) return { ok: false, reason }
    try {
      return { ok: true, value: await task(png) }
    } catch {
      return { ok: false, reason }
    }
  }
  return {
    copy: (dataUrl) =>
      using(dataUrl, '그림을 클립보드에 복사하지 못했습니다.', async (png) => {
        await deps.copyImage(png)
        return true
      }),
    save: (dataUrl) =>
      using(dataUrl, '그림을 저장하지 못했습니다. 다른 폴더를 골라 보세요.', async (png) => {
        const path = await deps.askSavePath(captureName(deps.now()))
        if (path !== null) await writeFile(path, png)
        return path !== null
      })
  }
}
