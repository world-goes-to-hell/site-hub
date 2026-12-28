import { describe, expect, it } from 'vitest'
import { gathered, swirlDirection, swirlRing } from './swirl'

const steps = Array.from({ length: 21 }, (_, index) => index / 20)

describe('소용돌이', () => {
  it('펼친 창은 줄거나 돌지 않는다', () => {
    for (const distance of steps) expect(swirlRing(0, distance)).toEqual({ scale: 1, turn: 0 })
  })

  it('끝나면 모두 버튼으로 들어간다', () => {
    for (const distance of steps) expect(swirlRing(1, distance).scale).toBeCloseTo(0)
  })

  it('버튼에 가까운 곳부터 빨려 들어가고, 먼 곳은 제자리에 남아 있다', () => {
    expect(swirlRing(0.3, 0.1).scale).toBeLessThan(0.7)
    expect(swirlRing(0.3, 1)).toEqual({ scale: 1, turn: 0 })
  })

  it('버튼에 다가갈 때까지는 거의 돌지 않아 창이 통째로 회전하지 않는다', () => {
    for (const amount of steps) {
      const { scale, turn } = swirlRing(amount, 1)
      if (scale > 0.5) expect(turn).toBeLessThan(Math.PI / 4)
    }
  })

  it('먼 곳이 가까운 곳을 앞지르지 않아 그림이 겹치지 않는다', () => {
    for (const amount of steps) {
      const places = steps.map((distance) => distance * swirlRing(amount, distance).scale)
      expect(places).toEqual([...places].sort((a, b) => a - b))
    }
  })

  it.each([
    ['오른쪽 아래의 버튼 위에 연 창은 왼쪽으로', { x: 610, y: 100 }, { x: 944, y: 828 }, -1],
    ['왼쪽 아래의 버튼 위에 연 창은 오른쪽으로', { x: 16, y: 100 }, { x: 16, y: 828 }, 1],
    ['오른쪽 위의 버튼 아래에 연 창은 왼쪽으로', { x: 610, y: 80 }, { x: 944, y: 16 }, 1],
    ['왼쪽 위의 버튼 아래에 연 창은 오른쪽으로', { x: 16, y: 80 }, { x: 16, y: 16 }, -1],
    ['버튼 왼쪽에 아래를 맞춰 연 창은 위로', { x: 546, y: 164 }, { x: 944, y: 500 }, 1]
  ] as const)('%s 휘감긴다', (_name, panel, button, expected) => {
    const [width, height] = [390, 720]
    expect(
      swirlDirection({ ...panel, width, height }, { ...button, width: 56, height: 56 })
    ).toBe(expected)
  })

  it('열 때는 버튼에서 펼쳐지고 닫을 때는 반대다', () => {
    expect([gathered('in', 0), gathered('in', 1)]).toEqual([1, 0])
    expect([gathered('out', 0), gathered('out', 1)]).toEqual([0, 1])
  })
})
