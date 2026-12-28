import { describe, expect, it } from 'vitest'
import { easeOut, slideFrame, slides } from './motion'

const wide = { x: 54, y: 92, width: 946, height: 608 }
const narrow = { x: 236, y: 92, width: 764, height: 608 }

describe('slides', () => {
  it('오른쪽 아래가 그대로이고 왼쪽이나 위만 바뀌면 밀어서 옮긴다', () => {
    expect(slides(wide, narrow)).toBe(true)
    expect(slides(narrow, { ...narrow, y: 140, height: 560 })).toBe(true)
  })

  it.each([
    ['바뀌지 않음', wide],
    ['창 크기가 바뀜', { ...wide, width: 1200 }],
    ['창 높이가 바뀜', { ...wide, height: 700 }],
    ['자리가 없음', { x: 1000, y: 92, width: 0, height: 608 }]
  ])('%s: 바로 놓는다', (_name, to) => {
    expect(slides(wide, to)).toBe(false)
    expect(slides(to, wide)).toBe(false)
  })
})

describe('slideFrame', () => {
  it('처음과 끝은 정확한 자리다', () => {
    expect(slideFrame(wide, narrow, 0)).toEqual(wide)
    expect(slideFrame(wide, narrow, 1)).toEqual(narrow)
  })

  it('움직이는 동안 크기는 큰 쪽을 써서 빈틈이 없고, 끝에서 한 번만 바뀐다', () => {
    for (const [from, to] of [[wide, narrow], [narrow, wide]]) {
      const middle = slideFrame(from, to, 0.5)
      expect(middle.width).toBe(946)
      expect(middle.x).toBeGreaterThan(54)
      expect(middle.x).toBeLessThan(236)
      expect(Number.isInteger(middle.x)).toBe(true)
    }
  })
})

describe('easeOut', () => {
  it('빠르게 출발해 천천히 멈춘다', () => {
    expect([easeOut(0), easeOut(1)]).toEqual([0, 1])
    expect(easeOut(0.5)).toBeGreaterThan(0.9)
  })
})
