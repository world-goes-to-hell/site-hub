import { describe, expect, it, vi } from 'vitest'
import type { Cdp, FrameInfo } from './cdp'
import { accessIn, readFrames } from './page-probe'
import type { Access } from './policy'

const frame = (key: string, url: string, parentKey: string | null = null): FrameInfo => ({
  key,
  frameId: `id-${key}`,
  url,
  creatorUrl: null,
  parentKey
})
const accessOf = ({ url }: FrameInfo): Access =>
  url.startsWith('dev:') ? 'control' : url.startsWith('prod:') ? 'read' : 'none'

function cdpOf(answers: readonly (readonly FrameInfo[])[]) {
  const left = [...answers]
  const send = vi.fn(async (method: string) =>
    method === 'DOMSnapshot.captureSnapshot' ? { documents: [], strings: [] } : { nodes: [] }
  )
  const cdp = {
    frames: async () => (left.length > 1 ? left.shift()! : left[0]),
    send
  } as unknown as Cdp
  return { cdp, send }
}

describe('accessIn', () => {
  it('바깥 화면 중 가장 엄격한 쪽을 따른다', () => {
    const frames = [frame('f0', 'prod:'), frame('f1', 'dev:', 'f0'), frame('f2', 'dev:', 'f1')]
    expect(accessIn(frames, frames[2], accessOf)).toBe('read')
  })
})

describe('readFrames', () => {
  it('막힌 frame의 내용은 가져오지 않는다', async () => {
    const { cdp, send } = cdpOf([[frame('f0', 'dev:'), frame('f1', 'other:', 'f0')]])
    const read = await readFrames(cdp, accessOf)
    expect(read.map(({ key, access }) => [key, access])).toEqual([
      ['f0', 'control'],
      ['f1', 'none']
    ])
    expect(send).not.toHaveBeenCalledWith(
      'Accessibility.getFullAXTree',
      { frameId: 'id-f1' },
      undefined
    )
  })

  it('읽는 동안 다른 화면으로 이동하면 다시 읽는다', async () => {
    const { cdp } = cdpOf([[frame('f0', 'dev:')], [frame('f1', 'other:')], [frame('f1', 'other:')]])
    expect((await readFrames(cdp, accessOf)).map(({ key, access }) => [key, access])).toEqual([
      ['f1', 'none']
    ])
  })

  it('계속 바뀌는 frame은 막는다', async () => {
    let made = 0
    const { cdp } = cdpOf([])
    const moving = {
      ...cdp,
      frames: async () => [frame('f0', 'dev:'), frame(`x${(made += 1)}`, 'dev:', 'f0')]
    } as Cdp
    expect((await readFrames(moving, accessOf)).map(({ access }) => access)).toEqual(['control', 'none'])
  })
})
