import { describe, expect, it } from 'vitest'
import { diffLines } from './lines'

describe('diffLines: 새로 열린 화면', () => {
  it('그대로인 요소는 빼고, 표와 행은 언제나 적는다', () => {
    const before = ['f0e1 link "메뉴"', 'f0e2 table "" 2행', 'f0e3 row 1 | 가', 'f0e4 row 2 | 나', 'text "총 2건"']
    const after = ['f2e1 link "메뉴"', 'f2e2 table "" 1행', 'f2e3 row 1 | 가', 'f2e5 button "새 버튼"', 'text "총 1건"']
    expect(diffLines(before, after)).toEqual({
      added: ['f2e2 table "" 1행', 'f2e3 row 1 | 가', 'f2e5 button "새 버튼"', 'text "총 1건"'],
      removed: 4,
      isReopened: true
    })
  })

  it('같은 문서에서 다시 만든 요소는 새 ref를 알 수 있게 적는다', () => {
    expect(diffLines(['f0e1 button "가"'], ['f0e9 button "가"'])).toEqual({
      added: ['f0e9 button "가"'],
      removed: 1,
      isReopened: false
    })
  })
})
