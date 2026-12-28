import { describe, expect, it } from 'vitest'
import { afterActiveChange, leaveNewTab } from './new-tab'

describe('leaveNewTab', () => {
  it('다른 탭이나 홈으로 옮기면 새 탭을 남겨 둔다', () => {
    expect(leaveNewTab('selected')).toBe('kept')
    expect(leaveNewTab('kept')).toBe('kept')
  })

  it('새 탭이 없으면 만들지 않는다', () => {
    expect(leaveNewTab('none')).toBe('none')
  })
})

describe('afterActiveChange', () => {
  it('새 탭에서 사이트나 주소를 열면 새 탭이 사라진다', () => {
    expect(afterActiveChange('selected', null, 'a')).toBe('none')
  })

  it('보던 탭에서 + 를 눌러 홈으로 옮겨 가는 동안에는 남는다', () => {
    expect(afterActiveChange('selected', 'a', 'a')).toBe('selected')
    expect(afterActiveChange('selected', 'a', null)).toBe('selected')
  })

  it('남겨 둔 새 탭은 다른 것을 열어도 그대로다', () => {
    expect(afterActiveChange('kept', null, 'a')).toBe('kept')
  })
})
