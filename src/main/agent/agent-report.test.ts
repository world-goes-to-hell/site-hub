import { describe, expect, it } from 'vitest'
import { actReport, noteText } from './agent-report'

const base = {
  url: 'https://ex.co.kr/dev/list?token=abc123',
  before: ['a'],
  after: ['a', 'b'],
  notes: [],
  secrets: []
}

describe('actReport', () => {
  it('성공 여부, 가린 주소, 바뀐 줄을 적는다', () => {
    expect(actReport({ ...base, result: { ok: true } })).toBe(
      ['모든 동작을 마쳤습니다.', '주소: https://ex.co.kr/dev/list?token=***', '새로 나온 줄 1개, 사라진 줄 0개', 'b'].join('\n')
    )
  })

  it('실패한 동작의 번호, 이유, 후보를 적는다', () => {
    const result = { ok: false, step: 2, reason: '둘입니다.', candidates: ['f0e1 button "가"'] } as const
    const text = actReport({ ...base, result })
    expect(text).toContain('2번째 동작에서 멈췄습니다: 둘입니다.')
    expect(text).toContain('후보:\nf0e1 button "가"')
  })

  it('바뀐 줄이 많으면 60줄만 적는다', () => {
    const after = Array.from({ length: 100 }, (_, index) => `줄 ${index}`)
    const text = actReport({ ...base, after, result: { ok: true } })
    expect(text).toContain('줄 59')
    expect(text).not.toContain('줄 60')
  })

  it('어디에 있든 비밀번호를 가린다', () => {
    const notes = [noteText('alert', '비밀번호 pa-ss1')]
    const result = { ok: false, step: 1, reason: 'pa-ss1' } as const
    const text = actReport({ ...base, after: ['pa-ss1'], notes, result, secrets: ['pa-ss1'] })
    expect(text).not.toContain('pa-ss1')
  })
})

describe('actReport: 덧붙이는 말', () => {
  it('확인할 점을 결과 바로 뒤에 적는다', () => {
    const text = actReport({ ...base, result: { ok: true, remarks: ['2번째 확인은 …'] } })
    expect(text).toMatch(/^모든 동작을 마쳤습니다\.\n2번째 확인은 …\n주소/)
  })

  it('끝난 뒤 화면을 읽지 못해도 동작의 결과를 알린다', () => {
    const text = actReport({ ...base, after: null, result: { ok: true } })
    expect(text).toContain('모든 동작을 마쳤습니다.')
    expect(text).toContain('화면을 읽지 못했습니다')
  })
})

describe('noteText', () => {
  it('비밀번호를 가린 뒤에 자른다', () => {
    const text = noteText('화면 오류', `${'가'.repeat(495)}Secret!Pw@99`, ['Secret!Pw@99'])
    expect(text).not.toContain('Secr')
  })

  it('오류에 든 토큰과 주소의 값을 가린다', () => {
    const text = noteText('화면 오류', 'token=abcdef https://ex.co.kr/a?key=secret')
    expect(text).toBe('화면 오류: token=*** https://ex.co.kr/a?key=***')
  })
})

describe('숫자로 된 비밀번호', () => {
  it('ref는 가리지 않는다', () => {
    const line = 'f0e1234 button "1234"'
    const text = actReport({ ...base, after: [line], result: { ok: true }, secrets: ['1234'] })
    expect(text).toContain('f0e1234 button "***"')
  })
})

describe('actReport: 중간에 읽은 화면', () => {
  it('동작의 번호와 함께 거른 줄을 적는다', () => {
    const page = { lines: ['text "총 2건"', 'f0e1 button "조회"'], elements: [], texts: [], tables: [], isBlocked: false, isPartial: false }
    const text = actReport({ ...base, result: { ok: true, reads: [{ step: 3, page, filter: '총' }] } })
    expect(text).toContain('3번째 동작에서 읽은 줄:\ntext "총 2건"\n주소')
  })

  it('거르지 않고 읽으면 바뀐 줄만 적고, 그 뒤의 변화를 따로 적는다', () => {
    const lines = ['f1e1 link "메뉴"', 'f1e2 row 1 | 가']
    const page = { lines, elements: [], texts: [], tables: [], isBlocked: false, isPartial: false }
    const text = actReport({
      ...base,
      before: ['f0e1 link "메뉴"'],
      after: [...lines, 'text "상세"'],
      result: { ok: true, reads: [{ step: 2, page }] }
    })
    expect(text).toContain('2번째 동작까지 새로 나온 줄:\nf1e2 row 1 | 가\n주소')
    expect(text).toContain('화면이 새로 열렸습니다')
    expect(text.endsWith('2번째 동작 뒤에 새로 나온 줄 1개, 사라진 줄 0개\ntext "상세"')).toBe(true)
    expect(text).not.toContain('메뉴')
  })

  it('화면이 새로 열렸으면 앞의 ref를 쓸 수 없다고 알린다', () => {
    const text = actReport({ ...base, before: ['f0e1 a "가"'], after: ['f1e1 a "가"'], result: { ok: true } })
    expect(text).toContain('화면이 새로 열렸습니다')
    expect(text).not.toContain('f1e1')
  })
})
