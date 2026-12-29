import { describe, expect, test } from 'vitest'
import { NEW_TAB_STOP, stopFor } from './tab-cycle'

const bar = ['a', 'b']
const at = (current: string | null) => ({ bar, newTab: false, current })

describe('stopFor', () => {
  test('탭 줄의 순서대로 홈까지 돈다', () => {
    expect(stopFor('next-tab', at(null))).toBe('a')
    expect(stopFor('next-tab', at('b'))).toBeNull()
    expect(stopFor('previous-tab', at(null))).toBe('b')
    expect(stopFor('previous-tab', at('a'))).toBeNull()
  })

  test('숫자는 탭 줄의 자리이고, 첫 번째는 홈이다', () => {
    expect(stopFor('tab-1', at('a'))).toBeNull()
    expect(stopFor('tab-3', at('a'))).toBe('b')
    expect(stopFor('tab-4', at('a'))).toBeUndefined()
    expect(stopFor('last-tab', at('a'))).toBe('b')
  })

  test('새 탭은 탭 줄의 끝이다', () => {
    const state = { bar, newTab: true, current: 'b' }
    expect(stopFor('next-tab', state)).toBe(NEW_TAB_STOP)
    expect(stopFor('last-tab', state)).toBe(NEW_TAB_STOP)
  })

  test('탭 줄에 없는 공통 업무 화면에서는 처음이나 끝으로 간다', () => {
    expect(stopFor('next-tab', at('common'))).toBeNull()
    expect(stopFor('previous-tab', at('common'))).toBe('b')
  })

  test('다른 단축키는 탭을 바꾸지 않는다', () => {
    expect(stopFor('find', at('a'))).toBeUndefined()
  })
})
