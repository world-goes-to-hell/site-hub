import { describe, expect, it } from 'vitest'
import { keepsValue } from './field-value'

describe('keepsValue', () => {
  it.each([
    ['김하나', '김하나'],
    ['1234567', '1,234,567'],
    ['1,234', '1234'],
    ['01012345678', '010-1234-5678'],
    ['2026-01-02', '20260102'],
    ['20260102', '2026.01.02'],
    ['-1000', '-1,000'],
    ['가 나', '가  나'],
    ['***', '***']
  ])('칸이 기호를 넣은 것은 같은 값이다: %s → %s', (text, value) => {
    expect(keepsValue(text, value)).toBe(true)
  })

  it.each([
    ['12345', '123'],
    ['1.5', '15'],
    ['15', '1.5'],
    ['-100', '100'],
    ['100', '-100'],
    ['a@b.c', 'abc'],
    ['가', '']
  ])('뜻이 달라진 값은 다르다: %s → %s', (text, value) => {
    expect(keepsValue(text, value)).toBe(false)
  })
})
