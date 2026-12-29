import { describe, expect, test } from 'vitest'
import { isEarlierReport } from './report-draft'

const made = { tabId: 't1', url: 'https://ex.co.kr/list', at: 1_000_000 }
const minutes = (count: number): number => made.at + count * 60_000

describe('isEarlierReport', () => {
  test('같은 화면에서 곧바로 다시 열면 이어 쓰는 것이다', () => {
    expect(isEarlierReport(made, { tabId: 't1', url: made.url }, minutes(9))).toBe(false)
  })

  test('다른 탭이나 다른 주소면 이전 것이다', () => {
    expect(isEarlierReport(made, { tabId: 't2', url: made.url }, made.at)).toBe(true)
    expect(isEarlierReport(made, { tabId: 't1', url: 'https://ex.co.kr/view' }, made.at)).toBe(true)
  })

  test('같은 화면이라도 10분이 지나면 이전 것이다', () => {
    expect(isEarlierReport(made, { tabId: 't1', url: made.url }, minutes(11))).toBe(true)
  })
})
