import { describe, expect, it } from 'vitest'
import { arrowHead, extendMark, isTiny, startMark } from './capture-model'

const at = (x: number, y: number) => ({ x, y })

describe('캡처 표시', () => {
  it('펜은 지나간 자리를 남기고, 상자는 시작과 끝만 둔다', () => {
    const drag = (tool: 'pen' | 'box') =>
      extendMark(extendMark(startMark(tool, at(0, 0)), at(5, 5)), at(9, 2)).points
    expect(drag('pen')).toEqual([at(0, 0), at(0, 0), at(5, 5), at(9, 2)])
    expect(drag('box')).toEqual([at(0, 0), at(9, 2)])
  })

  it('누르기만 한 표시를 가려낸다', () => {
    expect(isTiny(extendMark(startMark('box', at(10, 10)), at(12, 11)), 4)).toBe(true)
    expect(isTiny(extendMark(startMark('box', at(10, 10)), at(30, 10)), 4)).toBe(false)
    // 펜으로 한 바퀴 돌아온 것은 남긴다.
    const loop = extendMark(extendMark(startMark('pen', at(0, 0)), at(40, 0)), at(0, 0))
    expect(isTiny(loop, 4)).toBe(false)
  })

  it('화살촉은 끝점에서 뒤로 벌어진다', () => {
    const [left, right] = arrowHead(at(0, 0), at(100, 0), 10)
    expect([left.x, right.x].every((x) => x > 90 && x < 92)).toBe(true)
    expect(left.y).toBeCloseTo(-5)
    expect(right.y).toBeCloseTo(5)
  })
})
