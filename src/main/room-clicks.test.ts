import { describe, expect, it, vi } from 'vitest'
import { createRoomClicks } from './room-clicks'

function setup() {
  const send = vi.fn()
  let time = 0
  const clicks = createRoomClicks<object>({ send, now: () => time })
  return { send, clicks, page: {}, wait: (ms: number) => (time += ms) }
}

describe('createRoomClicks', () => {
  it('준비된 페이지에는 바로 넘긴다', () => {
    const { send, clicks, page } = setup()
    expect(clicks.ready(page)).toBe(true)
    expect(clicks.ready(page)).toBe(false)
    clicks.deliver(page, 'r1', 'm1')
    expect(send.mock.calls).toEqual([[page, 'r1', 'm1']])
  })

  it('준비되지 않은 페이지에는 준비된 뒤에 마지막 클릭만 한 번 넘긴다', () => {
    const { send, clicks, page } = setup()
    clicks.deliver(page, 'r1', 'm1')
    clicks.deliver(page, 'r2', 'm2')
    clicks.ready({})
    expect(send).not.toHaveBeenCalled()
    clicks.ready(page)
    clicks.ready(page)
    expect(send.mock.calls).toEqual([[page, 'r2', 'm2']])
  })

  it('페이지가 바뀌면 다시 준비될 때까지 기다린다', () => {
    const { send, clicks, page } = setup()
    clicks.ready(page)
    clicks.left(page)
    expect(clicks.isReady(page)).toBe(false)
    clicks.deliver(page, 'r1', 'm1')
    expect(send).not.toHaveBeenCalled()
    clicks.ready(page)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('오래 기다린 클릭은 버린다', () => {
    const { send, clicks, page, wait } = setup()
    clicks.deliver(page, 'r1', 'm1')
    wait(60_001)
    clicks.ready(page)
    expect(send).not.toHaveBeenCalled()
  })
})
