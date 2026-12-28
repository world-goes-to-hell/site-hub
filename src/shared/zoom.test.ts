import { describe, expect, it } from 'vitest'
import { isZoom, nextZoom } from './zoom'

describe('배율', () => {
  it('한 단계씩 키우고 줄이고, 처음으로 되돌린다', () => {
    expect([nextZoom(1, 'in'), nextZoom(1, 'out'), nextZoom(1.5, 'reset')]).toEqual([1.1, 0.9, 1])
  })

  it('끝 단계를 넘지 않는다', () => {
    expect([nextZoom(3, 'in'), nextZoom(0.5, 'out')]).toEqual([3, 0.5])
  })

  it('단계 사이의 값이나 오차가 있는 값에서도 다음 단계로 간다', () => {
    expect([nextZoom(1.05, 'in'), nextZoom(1.05, 'out')]).toEqual([1.1, 1])
    expect(nextZoom(1.1000000001, 'in')).toBe(1.25)
  })

  it('저장할 수 있는 배율만 받는다', () => {
    expect([1, 0.5, 3].every(isZoom)).toBe(true)
    expect([0, 0.4, 3.1, NaN, '1', null].some(isZoom)).toBe(false)
  })
})
