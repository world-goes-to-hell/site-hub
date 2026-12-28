import type { Site } from '../../shared/types'
import { matchSite } from '../../shared/url-match'

export const MAX_ICON_BYTES = 200_000
/** 화면이 알려 준 아이콘 주소 가운데 차례로 받아 볼 수. */
const MAX_CANDIDATES = 3

function startsWith(bytes: Uint8Array, signature: readonly number[], at = 0): boolean {
  return signature.every((value, index) => bytes[at + index] === value)
}

const ascii = (value: string): number[] => [...value].map((char) => char.charCodeAt(0))

/** 주석 본문은 '-->'를 넘지 못해야 한다. 넘을 수 있으면 되짚기가 폭증해 앱이 멈춘다. */
const SVG_HEAD = /^(<\?xml[^>]*>\s*)?(<!--(?:(?!-->)[\s\S])*-->\s*|<!DOCTYPE\s+svg[^>]*>\s*)*<svg[\s>]/

/** 서버가 알려 주는 형식은 믿지 않고 내용으로 정한다. */
function imageType(bytes: Uint8Array): string | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png'
  if (startsWith(bytes, [0, 0, 1, 0])) return 'image/x-icon'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(bytes, ascii('GIF8'))) return 'image/gif'
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp'
  const head = new TextDecoder().decode(bytes.slice(0, 500)).trimStart()
  return SVG_HEAD.test(head) ? 'image/svg+xml' : null
}

/** 앱 화면에 보일 수 있는 그림이면 data URL, 아니면 null. */
export function iconDataUrl(bytes: Uint8Array): string | null {
  const type = bytes.length <= MAX_ICON_BYTES ? imageType(bytes) : null
  return type && `data:${type};base64,${Buffer.from(bytes).toString('base64')}`
}

/** max를 넘는 순간 그만 받는다. 다 받고 나서 재면 큰 파일이 메모리를 다 쓴다. */
export async function readLimited(
  stream: ReadableStream<Uint8Array>,
  max: number
): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks)
    size += value.length
    if (size > max) {
      await reader.cancel()
      throw new Error('아이콘이 너무 큽니다.')
    }
    chunks.push(value)
  }
}

/** 알려 준 주소를 차례로 받아, 앱 화면에 보일 수 있는 첫 그림. 없으면 null. */
export async function firstIcon(
  download: (url: string) => Promise<Uint8Array>,
  urls: readonly string[]
): Promise<string | null> {
  // data: 주소는 화면이 안 읽은 수를 그려 넣은 그림일 수 있어 쓰지 않는다.
  const candidates = urls.filter((url) => /^https?:/i.test(url)).slice(0, MAX_CANDIDATES)
  for (const url of candidates) {
    try {
      const icon = iconDataUrl(await download(url))
      if (icon) return icon
    } catch {
      // 아이콘은 없어도 글자로 보인다. 다음 주소를 받아 본다.
    }
  }
  return null
}

export interface FaviconDeps {
  sites(): readonly Site[]
  save(site: Site, icon: string): Promise<void>
}

/** 아이콘을 알린 화면. */
export interface FaviconSource {
  readonly siteId: string | null
  readonly pageUrl: string
  /** 그 화면의 로그인 상태로 받는다. */
  download(url: string): Promise<Uint8Array>
}

export async function keepFavicon(
  deps: FaviconDeps,
  { siteId, pageUrl, download }: FaviconSource,
  urls: readonly string[]
): Promise<void> {
  if (siteId === null) return
  // 로그인하러 다른 곳에 가 있는 동안의 아이콘은 이 사이트의 것이 아니다.
  const site = matchSite(pageUrl, deps.sites(), siteId)
  if (site?.id !== siteId) return
  const icon = await firstIcon(download, urls)
  if (icon) await deps.save(site, icon)
}
