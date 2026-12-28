import { describe, expect, it, vi } from 'vitest'
import { testSite } from '../../shared/test-site'
import type { Site } from '../../shared/types'
import { iconDataUrl, keepFavicon, readLimited } from './favicons'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const ICO = new Uint8Array([0, 0, 1, 0, 1, 0])
const text = (value: string): Uint8Array => new TextEncoder().encode(value)

describe('iconDataUrl', () => {
  it.each([
    ['png', PNG, 'data:image/png;base64,'],
    ['ico', ICO, 'data:image/x-icon;base64,'],
    ['jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'data:image/jpeg;base64,'],
    ['gif', text('GIF89a'), 'data:image/gif;base64,'],
    ['webp', text('RIFF0000WEBPVP8 '), 'data:image/webp;base64,'],
    ['svg', text('<?xml version="1.0"?>\n<svg xmlns="x"></svg>'), 'data:image/svg+xml;base64,']
  ])('%s은 내용으로 형식을 정한다', (_name, bytes, prefix) => {
    expect(iconDataUrl(bytes)).toMatch(new RegExp(`^${prefix.replace('+', '\\+')}`))
  })

  it('DOCTYPE이 있는 svg도 받는다', () => {
    const svg = '<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C" "x.dtd">\n<!-- a --><svg></svg>'
    expect(iconDataUrl(text(svg))).toMatch(/^data:image\/svg\+xml/)
  })

  it('주석만 이어지는 내용에도 곧바로 답한다', () => {
    const started = performance.now()
    expect(iconDataUrl(text(`${'<!---->'.repeat(28)}x`))).toBeNull()
    expect(performance.now() - started).toBeLessThan(200)
  })

  it.each([
    ['빈 값', new Uint8Array()],
    ['HTML 오류 화면', text('<!doctype html><title>404</title>')],
    ['너무 큰 그림', new Uint8Array([...PNG, ...new Uint8Array(200_000)])]
  ])('%s은 쓰지 않는다', (_name, bytes) => {
    expect(iconDataUrl(bytes)).toBeNull()
  })
})

describe('keepFavicon', () => {
  const site = testSite('a', 'https://app.example.com/main')
  const setup = (pageUrl: string) => {
    const save = vi.fn<(of: Site, icon: string) => Promise<void>>().mockResolvedValue()
    const download = vi.fn<(url: string) => Promise<Uint8Array>>().mockResolvedValue(PNG)
    const run = (siteId: string | null, urls: string[]): Promise<void> =>
      keepFavicon({ sites: () => [site], save }, { siteId, pageUrl, download }, urls)
    return { save, download, run }
  }

  it('그 사이트의 화면이면 받은 그림을 저장한다', async () => {
    const { save, download, run } = setup('https://app.example.com/main/home')
    await run('a', ['chrome://x', 'https://app.example.com/favicon.ico'])
    expect(download).toHaveBeenCalledWith('https://app.example.com/favicon.ico')
    expect(save).toHaveBeenCalledWith(site, expect.stringMatching(/^data:image\/png/))
  })

  it.each([
    ['다른 곳의 화면', 'https://sso.example.net/login', 'a'],
    ['임시 탭', 'https://app.example.com/main', null]
  ])('%s의 그림은 받지 않는다', async (_name, pageUrl, siteId) => {
    const { download, run } = setup(pageUrl)
    await run(siteId, ['https://app.example.com/favicon.ico'])
    expect(download).not.toHaveBeenCalled()
  })

  it('화면에서 그려 넣은 그림은 받지 않는다', async () => {
    const { download, run } = setup('https://app.example.com/main')
    await run('a', ['data:image/png;base64,AAAA'])
    expect(download).not.toHaveBeenCalled()
  })

  it('첫 그림을 쓸 수 없으면 다음 것을 받는다', async () => {
    const { save, download, run } = setup('https://app.example.com/main')
    download.mockRejectedValueOnce(new Error('404'))
    await run('a', ['https://app.example.com/none.ico', 'https://app.example.com/favicon.ico'])
    expect(save).toHaveBeenCalledOnce()
  })

  it('받지 못하면 저장하지 않고 조용히 넘어간다', async () => {
    const { save, download, run } = setup('https://app.example.com/main')
    download.mockRejectedValue(new Error('offline'))
    await run('a', ['https://app.example.com/favicon.ico'])
    expect(save).not.toHaveBeenCalled()
  })
})

describe('readLimited', () => {
  const chunks = (...sizes: number[]) => {
    let pulled = 0
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (pulled === sizes.length) return controller.close()
          controller.enqueue(new Uint8Array(sizes[pulled]).fill(pulled + 1))
          pulled += 1
        },
        cancel() {
          cancelled = true
        }
      },
      { highWaterMark: 0 }
    )
    return { stream, state: () => ({ pulled, cancelled }) }
  }

  it('나뉘어 온 내용을 이어 붙인다', async () => {
    expect([...(await readLimited(chunks(2, 1).stream, 3))]).toEqual([1, 1, 2])
  })

  it('한도를 넘으면 더 받지 않고 그만둔다', async () => {
    const { stream, state } = chunks(2, 2, 2, 2)
    await expect(readLimited(stream, 3)).rejects.toThrow()
    expect(state()).toEqual({ pulled: 2, cancelled: true })
  })
})
