import { describe, expect, it } from 'vitest'
import { boundsOf, paintOver } from './page-shot'

describe('paintOver', () => {
  const white = Buffer.alloc(4 * 3 * 4, 255)
  const dark = (bitmap: Buffer): number[] =>
    Array.from({ length: 12 }, (_, at) => at).filter((at) => bitmap[at * 4] !== 255)

  it('영역을 칠하고 원본은 그대로 둔다', () => {
    const painted = paintOver(white, { width: 4, height: 3 }, [{ x: 1, y: 1, width: 2, height: 1 }])
    expect(dark(painted)).toEqual([5, 6])
    expect(dark(white)).toEqual([])
  })

  it('화소에 걸친 가장자리까지 칠하고, 그림 밖은 무시한다', () => {
    const size = { width: 4, height: 3 }
    expect(dark(paintOver(white, size, [{ x: 0.5, y: 0.2, width: 0.2, height: 0.9 }]))).toEqual([0, 4])
    expect(dark(paintOver(white, size, [{ x: -5, y: 2, width: 6, height: 9 }]))).toEqual([8])
    expect(dark(paintOver(white, size, [{ x: 9, y: 9, width: 6, height: 9 }]))).toEqual([])
  })
})

describe('boundsOf', () => {
  it('기울어진 네 점을 감싸는 네모를 준다', () => {
    expect(boundsOf([1, 2, 5, 1, 6, 4, 2, 5], { x: 10, y: 20 })).toEqual({
      x: 11,
      y: 21,
      width: 5,
      height: 4
    })
  })
})
