import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMotion } from './motion'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('createMotion', () => {
  it('0보다 큰 진행에서 1까지 늘리고, 끝을 한 번 알린다', () => {
    const steps: number[] = []
    const done = vi.fn()
    const motion = createMotion(() => false)
    motion.run(100, (progress) => steps.push(progress), done)
    expect(steps).toEqual([0])
    vi.advanceTimersByTime(300)
    expect(steps.at(-1)).toBe(1)
    expect(steps.length).toBeGreaterThan(5)
    expect([...steps].sort((a, b) => a - b)).toEqual(steps)
    expect(done).toHaveBeenCalledTimes(1)
    expect(motion.active()).toBe(false)
  })

  it('중간에 끝내면 바로 끝 자리로 가고 더 움직이지 않는다', () => {
    const step = vi.fn()
    const done = vi.fn()
    const motion = createMotion(() => false)
    motion.run(100, step, done)
    vi.advanceTimersByTime(30)
    motion.finish()
    expect(step).toHaveBeenLastCalledWith(1)
    const { length } = step.mock.calls
    vi.advanceTimersByTime(300)
    expect(step).toHaveBeenCalledTimes(length)
    expect(done).toHaveBeenCalledTimes(1)
    motion.finish()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('새로 시작하면 앞의 움직임을 먼저 끝낸다', () => {
    const first = vi.fn()
    const motion = createMotion(() => false)
    motion.run(100, first)
    motion.run(100, vi.fn())
    expect(first).toHaveBeenLastCalledWith(1)
  })

  it('애니메이션을 끈 PC에서는 바로 끝난다', () => {
    const step = vi.fn()
    const done = vi.fn()
    createMotion(() => true).run(100, step, done)
    expect(step.mock.calls).toEqual([[1]])
    expect(done).toHaveBeenCalledTimes(1)
  })
})
