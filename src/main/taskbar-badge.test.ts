import { describe, expect, test, vi } from 'vitest'
import type { NativeImage } from 'electron'
import { BADGE_SIZE, badgeBitmap, badgeText, createTaskbarBadge } from './taskbar-badge'

const WHITE = [255, 255, 255, 255]
const CLEAR = [0, 0, 0, 0]

const pixel = (bitmap: Buffer, x: number, y: number): number[] => {
  const at = (y * BADGE_SIZE + x) * 4
  return [...bitmap.subarray(at, at + 4)]
}

const count = (bitmap: Buffer, color: number[]): number => {
  let found = 0
  for (let y = 0; y < BADGE_SIZE; y += 1) {
    for (let x = 0; x < BADGE_SIZE; x += 1) {
      if (pixel(bitmap, x, y).join() === color.join()) found += 1
    }
  }
  return found
}

describe('badgeText', () => {
  test.each([
    [0, ''],
    [1, '1'],
    [42, '42'],
    [99, '99'],
    [100, '99+']
  ])('안 읽은 수 %i는 "%s"이다', (total, text) => {
    expect(badgeText(total)).toBe(text)
  })
})

describe('badgeBitmap', () => {
  test('모서리는 비고, 원 안에 흰 숫자를 그린다', () => {
    const bitmap = badgeBitmap('1')
    expect(bitmap).toHaveLength(BADGE_SIZE * BADGE_SIZE * 4)
    expect(pixel(bitmap, 0, 0)).toEqual(CLEAR)
    expect(count(bitmap, WHITE)).toBeGreaterThan(0)
  })

  test.each(['8', '88', '99+'])('%s의 글자는 그림을 벗어나지 않는다', (text) => {
    const bitmap = badgeBitmap(text)
    for (let edge = 0; edge < BADGE_SIZE; edge += 1) {
      for (const [x, y] of [[edge, 0], [edge, BADGE_SIZE - 1], [0, edge], [BADGE_SIZE - 1, edge]]) {
        expect(pixel(bitmap, x, y)).not.toEqual(WHITE)
      }
    }
  })

  test('숫자가 다르면 그림이 다르다', () => {
    expect(badgeBitmap('3').equals(badgeBitmap('8'))).toBe(false)
  })
})

describe('createTaskbarBadge', () => {
  const image = {} as NativeImage
  const setUp = () => {
    const window = { isDestroyed: vi.fn(() => false), setOverlayIcon: vi.fn() }
    return { window, badge: createTaskbarBadge(window, () => image) }
  }

  test('사이트의 안 읽은 수를 더해 보이고, 0이 되면 지운다', () => {
    const { window, badge } = setUp()
    badge.show({ mail: 2, chat: 3 })
    badge.show({})
    expect(window.setOverlayIcon.mock.calls).toEqual([
      [image, '안 읽은 알림 5개'],
      [null, '']
    ])
  })

  test('보이는 글자가 같으면 다시 그리지 않는다', () => {
    const { window, badge } = setUp()
    badge.show({})
    badge.show({ mail: 100 })
    badge.show({ mail: 120 })
    expect(window.setOverlayIcon).toHaveBeenCalledTimes(1)
  })

  test('창이 다시 나타나면 숫자가 있을 때만 다시 얹는다', () => {
    const { window, badge } = setUp()
    badge.redraw()
    expect(window.setOverlayIcon).not.toHaveBeenCalled()
    badge.show({ mail: 3 })
    badge.redraw()
    expect(window.setOverlayIcon.mock.calls).toEqual(Array(2).fill([image, '안 읽은 알림 3개']))
  })

  test('창이 없어졌으면 아무것도 하지 않는다', () => {
    const { window, badge } = setUp()
    window.isDestroyed.mockReturnValue(true)
    badge.show({ mail: 1 })
    expect(window.setOverlayIcon).not.toHaveBeenCalled()
  })
})
