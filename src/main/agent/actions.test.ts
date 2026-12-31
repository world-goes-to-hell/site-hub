import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentStep } from '../../shared/agent-tools'
import { ACT_LIMIT_MS, runSteps, type ActDeps, type PageInput } from './actions'
import { NotSentError } from './actions'
import { findShown, findTable, findTarget, titlesIn } from './find-target'
import type { Element, Page } from './page-reader'

const el = (id: number, role: string, name: string, frameKey = 'f0'): Element => ({
  ref: `${frameKey}e${id}`,
  frameKey,
  nodeId: id,
  role,
  name
})
const pageOf = (
  elements: readonly Element[],
  texts: readonly string[] = [],
  rows: readonly number[] = []
): Page => ({
  lines: [],
  elements,
  texts,
  tables: rows.map((count, at) => ({ ...el(90 + at, 'table', `표${at}`), rows: count, rowRefs: [] })),
  isBlocked: false,
  isPartial: false
})

const query = el(1, 'textbox', '이름')
const search = el(2, 'button', '조회')
const save = el(3, 'button', '저장')
const basic = pageOf([query, search, save])

function setup(overrides: Partial<ActDeps> = {}, page: Page = basic) {
  /** 실제로 보낸 입력만 적는다. */
  const sent: string[] = []
  const input: PageInput = {
    locate: async ({ nodeId }) => ({ x: nodeId, y: nodeId }),
    frameAt: async () => 'f0',
    focusedFrame: async () => 'f0',
    focus: async () => undefined,
    mouse: async ({ x }, count) => void sent.push(`mouse ${x} x${count}`),
    type: async (_element, text) => void sent.push(`type ${text}`),
    choose: async (_element, value) => void sent.push(`choose ${value}`),
    press: async (key) => void sent.push(`press ${key}`),
    acceptDialogs: vi.fn(),
    settle: async () => true
  }
  const deps: ActDeps = {
    page: async () => page,
    check: vi.fn(async () => ({ ok: true as const, value: null })),
    input,
    stopped: () => false,
    now: () => Date.now(),
    ...overrides
  }
  return { sent, input, deps, run: (...steps: AgentStep[]) => runSteps(steps, deps) }
}

/** 기다리는 동작이 끝날 때까지 시간을 보낸다. */
async function finished<T>(running: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(ACT_LIMIT_MS + 1000)
  return running
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('findTarget', () => {
  it('ref, 역할과 이름, 이름 순서로 찾는다', () => {
    const link = el(4, 'link', '조회')
    const elements = [query, search, link]
    expect(findTarget(elements, 'f0e4')).toEqual({ ok: true, value: link })
    expect(findTarget(elements, 'button 조회')).toEqual({ ok: true, value: search })
    expect(findTarget(elements, '이름')).toEqual({ ok: true, value: query })
  })

  it('둘 이상 맞으면 고르지 않고 후보를 준다', () => {
    const found = findTarget([search, el(9, 'button', '조회')], 'button 조회')
    expect(found).toMatchObject({
      ok: false,
      candidates: ['f0e2 button "조회"', 'f0e9 button "조회"']
    })
  })

  it('버튼을 감싼 영역은 버튼과 이름이 같아도 후보로 치지 않는다', () => {
    expect(findTarget([el(8, 'clickable', '조회'), search], '조회')).toEqual({ ok: true, value: search })
  })

  it('없으면 비슷한 이름을 알려 준다', () => {
    const near = el(5, 'button', '조회 (F2)')
    expect(findTarget([near], 'button 조회')).toMatchObject({
      ok: false,
      candidates: ['f0e5 button "조회 (F2)"']
    })
  })
})

describe('titlesIn', () => {
  it('답에 적힌 내용과 같은 요소만 본 것으로 친다', () => {
    const text = 'f0e1 row 1 | 가\nf0e2 button "조회" 비활성\n후보:\nf0e4 link "상세"'
    const elements = [el(1, 'row', '1 | 나'), el(2, 'button', '조회'), el(3, 'link', '홈'), el(4, 'link', '상세')]
    expect(titlesIn(text, elements)).toEqual([
      ['f0e2', 'button 조회'],
      ['f0e4', 'link 상세']
    ])
    expect(titlesIn(text, [el(1, 'row', '1 | 가')])).toEqual([['f0e1', 'row 1 | 가']])
  })
})

describe('findTable', () => {
  const table = (id: number, name: string) => ({ ...el(id, 'table', name), rows: 1, rowRefs: [] })
  const orders = table(1, '주문 목록 - 번호, 이름')

  it('이름의 일부만 적어도 맞는 표가 하나뿐이면 고른다', () => {
    const tables = [orders, table(2, '회원 목록 - 번호')]
    expect(findTable(tables, 'table 주문 목록')).toEqual({ ok: true, value: orders })
    expect(findTable(tables, '주문')).toEqual({ ok: true, value: orders })
    expect(findTable(tables, '목록').ok).toBe(false)
    expect(findTable(tables, 'f0e9').ok).toBe(false)
  })
})

describe('findShown', () => {
  const table = el(1, 'table', '주문 표 - 지역, 주문일자')
  const row = el(2, 'row', '주문일자 |')

  it('이름이 맞는 요소가 없으면 그 글자를 담은 가장 작은 요소를 고른다', () => {
    expect(findShown([table, row], '주문일자')).toEqual({ ok: true, value: row })
    expect(findShown([table, row], 'f0e1')).toEqual({ ok: true, value: table })
  })

  it('이름이 맞는 요소가 여럿이면 고르지 않고 후보를 준다', () => {
    const same = [el(3, 'textbox', '등록일'), el(4, 'textbox', '등록일')]
    expect(findShown(same, '등록일')).toMatchObject({ ok: false, candidates: { length: 2 } })
  })

  it('없는 ref나 글자는 고르지 않는다', () => {
    expect(findShown([table, row], 'f0e9').ok).toBe(false)
    expect(findShown([table, row], '없음').ok).toBe(false)
  })
})

describe('findTarget: 읽은 뒤에 바뀐 요소', () => {
  it('ref의 내용이 읽은 때와 다르면 누르지 않는다', () => {
    const row = el(3, 'row', '박다섯')
    const changed = findTarget([row], 'f0e3', new Map([['f0e3', 'row 김하나']]))
    expect(changed).toMatchObject({ ok: false, candidates: ['f0e3 row "박다섯"'] })
    expect(findTarget([row], 'f0e3', new Map([['f0e3', 'row 박다섯']])).ok).toBe(true)
  })

  it('제목과 그 안의 링크가 이름이 같으면 링크를 고른다', () => {
    const link = el(4, 'link', '공지')
    expect(findTarget([el(3, 'heading', '공지'), link], '공지')).toEqual({ ok: true, value: link })
  })
})

describe('runSteps: 거짓 결과를 막는다', () => {
  it('표가 여럿이면 고르게 하고, 고른 표의 행만 센다', async () => {
    const { run } = setup({}, pageOf([], [], [1, 0]))
    expect(await finished(run({ do: 'expect', rows: { min: 1 } }))).toMatchObject({
      ok: false,
      candidates: ['f0e90 table "표0" 1행', 'f0e91 table "표1" 0행']
    })
    expect(await finished(run({ do: 'expect', rows: { min: 1 }, target: 'table 표1' }))).toMatchObject({
      ok: false,
      reason: '표의 행이 0개입니다.'
    })
    expect(await finished(run({ do: 'expect', rows: { max: 0 }, target: 'f0e91' }))).toEqual({ ok: true })
  })

  it('동작 전에도 맞던 조건이면 그렇게 알린다', async () => {
    const { run } = setup({}, pageOf([search], ['총 2건'], [2]))
    const result = await finished(run({ do: 'click', target: '조회' }, { do: 'expect', text: '총 2건' }))
    expect(result).toMatchObject({ ok: true, remarks: [expect.stringMatching(/^2번째.*전에도/)] })
  })

  it('요청이 끝나지 않았으면 알린다', async () => {
    const { deps, input } = setup()
    const slow = { ...deps, input: { ...input, settle: async () => false } }
    expect(await finished(runSteps([{ do: 'click', target: '조회' }], slow))).toMatchObject({
      ok: true,
      remarks: [expect.stringContaining('요청이 아직')]
    })
  })

  it('막힌 화면에서는 확인이 통과하지 않는다', async () => {
    const { run } = setup({}, { ...pageOf([]), isBlocked: true })
    const steps: AgentStep[] = [{ do: 'wait', text: '조회 중', gone: true }, { do: 'expect', rows: { max: 0 } }]
    for (const step of steps) {
      expect(await finished(run(step))).toMatchObject({ ok: false, reason: expect.stringContaining('막힌') })
    }
  })

  it('읽지 못한 화면이 있으면 없다는 확인이 통과하지 않는다', async () => {
    const { run } = setup({}, { ...pageOf([], ['총 1건']), isPartial: true })
    const reason = expect.stringContaining('읽지 못')
    expect(await finished(run({ do: 'wait', text: '조회 중', gone: true }))).toMatchObject({ ok: false, reason })
    expect(await finished(run({ do: 'expect', rows: { max: 0 } }))).toMatchObject({ ok: false, reason })
    expect(await finished(run({ do: 'expect', text: '총 1건' }))).toMatchObject({ ok: true })
  })

  it('확인하는 사이에 포커스가 다른 화면으로 옮겨 가면 키를 보내지 않는다', async () => {
    const { input, sent, deps } = setup()
    const frames = ['f0', 'f1']
    const moved = { ...input, focusedFrame: async () => frames.shift() ?? 'f1' }
    const result = await runSteps([{ do: 'press', key: 'Enter' }], { ...deps, input: moved })
    expect(result).toMatchObject({ ok: false, step: 1 })
    expect(sent).toEqual([])
  })

  it('건수는 다른 수의 일부와 맞지 않는다', async () => {
    const { run } = setup({}, pageOf([], ['총 11건, 1,234원']))
    expect((await finished(run({ do: 'expect', text: '1건' }))).ok).toBe(false)
    expect((await finished(run({ do: 'expect', text: '234원' }))).ok).toBe(false)
    expect((await finished(run({ do: 'expect', text: '11건' }))).ok).toBe(true)
  })

  it('입력을 보낸 뒤에 실패하면 이미 눌렸을 수 있다고 알린다', async () => {
    const { deps, input } = setup()
    const mouse = async (): Promise<void> => Promise.reject(new Error('화면이 응답하지 않습니다.'))
    const result = await finished(runSteps([{ do: 'click', target: '저장' }], { ...deps, input: { ...input, mouse } }))
    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining('이미 실행되었을 수') })
  })

  it('규칙이 막는 화면에는 포커스도 주지 않는다', async () => {
    const { deps, input } = setup({ check: async () => ({ ok: false, reason: '운영 화면입니다.' }) })
    const focus = vi.fn(async () => undefined)
    const locate = vi.fn(async () => ({ x: 1, y: 1 }))
    const steps: AgentStep[] = [{ do: 'fill', target: '이름', value: '가' }, { do: 'click', target: '조회' }]
    for (const step of steps) await finished(runSteps([step], { ...deps, input: { ...input, focus, locate } }))
    expect(focus).not.toHaveBeenCalled()
    expect(locate).not.toHaveBeenCalled()
  })

  it('누르기 직전에 다시 확인할 수 있게 하고, 그때 바뀌었으면 보내지 않는다', async () => {
    let isAllowed = true
    const { deps, input, sent } = setup({
      check: async () => (isAllowed ? { ok: true, value: null } : { ok: false, reason: '운영 화면입니다.' })
    })
    const mouse: PageInput['mouse'] = async (_point, _count, sure) => {
      isAllowed = false
      await sure()
      sent.push('눌렀다')
    }
    const result = await finished(runSteps([{ do: 'click', target: '조회' }], { ...deps, input: { ...input, mouse } }))
    expect(result).toEqual({ ok: false, step: 1, reason: '운영 화면입니다.' })
    expect(sent).toEqual([])
  })

  it('기다리거나 확인하는 동안에는 확인 창에서 확인을 누르지 않는다', async () => {
    const { run, input } = setup({}, pageOf([search], ['완료']))
    await finished(run({ do: 'click', target: '조회', accept: true }, { do: 'wait', text: '완료' }))
    expect(vi.mocked(input.acceptDialogs).mock.calls.flat()).toEqual([true, false, false])
  })
})

describe('runSteps', () => {
  it('동작을 차례로 실행한다', async () => {
    const { run, sent, input } = setup()
    const result = await finished(
      run(
        { do: 'fill', target: '이름', value: '김' },
        { do: 'select', target: 'f0e1', value: '대기' },
        { do: 'click', target: 'button 조회', accept: true },
        { do: 'dblclick', at: { x: 7, y: 7 } },
        { do: 'press', key: 'Enter' }
      )
    )
    expect(result).toEqual({ ok: true })
    expect(sent).toEqual(['type 김', 'choose 대기', 'mouse 2 x1', 'mouse 7 x2', 'press Enter'])
    expect(vi.mocked(input.acceptDialogs).mock.calls.map(([accept]) => accept)).toEqual([
      false,
      false,
      true,
      false,
      false,
      false
    ])
  })

  it('이름이 같은 버튼이 둘이면 아무것도 누르지 않는다', async () => {
    const { run, sent } = setup({}, pageOf([search, el(9, 'button', '조회')]))
    const result = await finished(run({ do: 'click', target: 'button 조회' }))
    expect(result).toMatchObject({ ok: false, step: 1, candidates: [expect.any(String), expect.any(String)] })
    expect(sent).toEqual([])
  })

  it('없어진 ref는 기다리지 않고 실패한다', async () => {
    const { run, sent } = setup()
    const result = await run({ do: 'click', target: 'f3e2' })
    expect(result).toEqual({ ok: false, step: 1, reason: '화면이 바뀌었습니다. 다시 읽으세요.' })
    expect(sent).toEqual([])
  })

  it('이름으로 찾는 요소는 나타날 때까지 기다린다', async () => {
    const pages = [pageOf([]), pageOf([]), basic]
    const { run, sent } = setup({ page: async () => pages.shift() ?? basic })
    expect(await finished(run({ do: 'click', target: '저장' }))).toEqual({ ok: true })
    expect(sent).toEqual(['mouse 3 x1'])
  })

  it.each<AgentStep>([
    { do: 'fill', target: '이름', value: '김' },
    { do: 'select', target: '이름', value: '김' },
    { do: 'click', target: '조회' },
    { do: 'click', at: { x: 1, y: 1 } },
    { do: 'press', key: 'Enter' }
  ])('규칙이 막으면 입력을 보내지 않는다: $do', async (step) => {
    const check = vi.fn(async () => ({ ok: false as const, reason: '운영 화면입니다.' }))
    const { run, sent } = setup({ check })
    expect(await finished(run(step))).toEqual({ ok: false, step: 1, reason: '운영 화면입니다.' })
    expect(check).toHaveBeenCalledWith('f0')
    expect(sent).toEqual([])
  })

  it('요소의 자리를 찾는 사이에 화면이 바뀌어도 입력 직전에 막는다', async () => {
    let moved = false
    const { deps, sent, input } = setup({
      check: async () => (moved ? { ok: false, reason: '운영 화면입니다.' } : { ok: true, value: null })
    })
    const slow: PageInput = {
      ...input,
      locate: async () => {
        moved = true
        return { x: 1, y: 1 }
      }
    }
    const result = await finished(runSteps([{ do: 'click', target: '조회' }], { ...deps, input: slow }))
    expect(result.ok).toBe(false)
    expect(sent).toEqual([])
  })

  it('좌표와 키 입력은 실제로 받는 frame으로 확인한다', async () => {
    const { deps, input } = setup()
    const inner: PageInput = {
      ...input,
      frameAt: async () => 'f7',
      focusedFrame: async () => 'f8'
    }
    await finished(
      runSteps([{ do: 'click', at: { x: 1, y: 1 } }, { do: 'press', key: 'Tab' }], { ...deps, input: inner })
    )
    expect(vi.mocked(deps.check).mock.calls.flat()).toEqual(['f7', 'f8', 'f8'])
  })

  it('실패하면 거기서 멈추고 다시 시도하지 않는다', async () => {
    const { deps, sent, input } = setup()
    const type = vi.fn(async () => Promise.reject(new NotSentError('읽기 전용입니다.')))
    const result = await finished(
      runSteps(
        [
          { do: 'click', target: '조회' },
          { do: 'fill', target: '이름', value: '김' },
          { do: 'click', target: '저장' }
        ],
        { ...deps, input: { ...input, type } }
      )
    )
    expect(result).toEqual({ ok: false, step: 2, reason: '읽기 전용입니다.' })
    expect(type).toHaveBeenCalledTimes(1)
    expect(sent).toEqual(['mouse 2 x1'])
  })

  it('중지하면 다음 동작을 실행하지 않는다', async () => {
    let stopped = false
    const { deps, sent, input } = setup({ stopped: () => stopped })
    const settle = async (): Promise<boolean> => {
      stopped = true
      return true
    }
    const result = await finished(
      runSteps(
        [
          { do: 'click', target: '조회' },
          { do: 'click', target: '저장' }
        ],
        { ...deps, input: { ...input, settle } }
      )
    )
    expect(result).toMatchObject({ ok: false, step: 2, reason: expect.stringContaining('중지') })
    expect(sent).toEqual(['mouse 2 x1'])
  })

  it('전체 시간이 지나면 멈춘다', async () => {
    let time = 0
    const { deps, sent, input } = setup({ now: () => time })
    const settle = async (): Promise<boolean> => {
      time += ACT_LIMIT_MS
      return true
    }
    const steps: AgentStep[] = [
      { do: 'click', target: '조회' },
      { do: 'click', target: '저장' }
    ]
    const result = await finished(runSteps(steps, { ...deps, input: { ...input, settle } }))
    expect(result).toMatchObject({ ok: false, step: 2, reason: expect.stringContaining('30초') })
    expect(sent).toEqual(['mouse 2 x1'])
  })

  it('글자가 나타나거나 사라질 때까지 기다린다', async () => {
    const pages = [pageOf([], ['조회  중']), pageOf([], ['조회  중']), pageOf([], ['총 3건'])]
    const { run } = setup({ page: async () => (pages.length > 1 ? pages.shift()! : pages[0]) })
    const steps: AgentStep[] = [
      { do: 'wait', text: '조회 중' },
      { do: 'wait', text: '조회 중', gone: true },
      { do: 'expect', text: '3건' }
    ]
    expect(await finished(run(...steps))).toEqual({ ok: true })
  })

  it('기다린 글자가 없거나 확인이 틀리면 실패한다', async () => {
    const { run } = setup({}, pageOf([], ['총 3건'], [3]))
    expect(await finished(run({ do: 'wait', text: '완료' }))).toMatchObject({ ok: false, step: 1 })
    expect(await finished(run({ do: 'expect', text: '4건' }))).toMatchObject({ ok: false, step: 1 })
    expect(await finished(run({ do: 'expect', rows: { min: 4 } }))).toEqual({
      ok: false,
      step: 1,
      reason: '표의 행이 3개입니다.'
    })
    expect(await finished(run({ do: 'expect', rows: { min: 1, max: 3 } }))).toEqual({ ok: true })
  })
})

describe('runSteps: 한 번에 끝내기', () => {
  const first = { ...el(20, 'row', '1 | 가'), row: undefined }
  const second = el(30, 'row', '2 | 나')
  const inRow = (id: number, role: string, name: string, row: Element) => ({ ...el(id, role, name), row: row.ref })
  const elements = [
    first,
    inRow(21, 'link', 'A-1', first),
    inRow(22, 'button', '삭제', first),
    second,
    inRow(31, 'link', 'A-2', second),
    inRow(32, 'button', '삭제', second)
  ]
  const table = { ...el(10, 'table', '결과'), rows: 2, rowRefs: [first.ref, second.ref] }
  const listPage: Page = { ...pageOf(elements), tables: [table] }

  it('N번째 행과 그 안의 요소를 누른다', async () => {
    const { run, sent } = setup({}, listPage)
    const result = await finished(
      run(
        { do: 'click', row: 1 },
        { do: 'click', row: 2, target: 'button 삭제' },
        { do: 'dblclick', row: 1, target: 'link 1', table: 'table 결과' }
      )
    )
    expect(result).toEqual({ ok: true })
    expect(sent).toEqual(['mouse 20 x1', 'mouse 32 x1', 'mouse 21 x2'])
  })

  it('없는 행이나 행 안에 없는 요소는 누르지 않고 후보를 준다', async () => {
    const { run, sent } = setup({}, listPage)
    expect(await finished(run({ do: 'click', row: 3 }))).toMatchObject({ ok: false, reason: '표의 행이 2개입니다.' })
    expect(await finished(run({ do: 'click', row: 1, target: 'link 2' }))).toMatchObject({
      ok: false,
      candidates: ['f0e21 link "A-1"', 'f0e22 button "삭제"']
    })
    expect(sent).toEqual([])
  })

  it('요청이 끝나지 않았으면 옛 결과의 행을 누르지 않는다', async () => {
    const { deps, sent, input } = setup({}, { ...listPage, texts: ['완료'] })
    const late = { ...deps, input: { ...input, settle: async () => false } }
    const click = { do: 'click', row: 1 } as const
    expect(await finished(runSteps([click, click], late))).toMatchObject({ ok: false, step: 2, reason: expect.stringContaining('끝나지 않아') })
    expect(sent).toEqual(['mouse 20 x1'])
  })

  it('새로 맞은 조건을 확인한 뒤에는 행을 누른다', async () => {
    let texts: readonly string[] = []
    const { deps, sent, input } = setup({ page: async () => ({ ...listPage, texts }) })
    const settle = async () => {
      texts = ['완료']
      return false
    }
    const click = { do: 'click', row: 1 } as const
    const steps = [click, { do: 'wait', text: '완료' } as const, click]
    expect(await finished(runSteps(steps, { ...deps, input: { ...input, settle } }))).toMatchObject({ ok: true })
    expect(sent).toHaveLength(2)
  })

  it("'link 1'이 순서로도 이름으로도 읽히고 서로 다르면 누르지 않는다", async () => {
    const mixed = pageOf([first, inRow(21, 'link', '제목', first), inRow(22, 'link', '1', first)])
    const { run, sent } = setup({}, { ...mixed, tables: [{ ...table, rows: 1, rowRefs: [first.ref] }] })
    expect(await finished(run({ do: 'click', row: 1, target: 'link 1' }))).toMatchObject({
      ok: false,
      candidates: ['f0e21 link "제목"', 'f0e22 link "1"']
    })
    expect(sent).toEqual([])
  })

  it('행 안의 요소도 읽은 뒤에 바뀌었으면 누르지 않는다', async () => {
    const { run, sent } = setup({ seen: new Map([['f0e22', 'button 승인']]) }, listPage)
    expect((await finished(run({ do: 'click', row: 1, target: 'f0e22' }))).ok).toBe(false)
    expect(sent).toEqual([])
  })

  it('읽는 동안과 끝난 뒤에는 확인 창에서 확인을 누르지 않는다', async () => {
    const { run, input } = setup({}, listPage)
    await finished(run({ do: 'click', row: 1, accept: true }, { do: 'read' }))
    expect(vi.mocked(input.acceptDialogs).mock.calls.flat()).toEqual([true, false, false])
  })

  it('표가 여럿이면 행을 고르지 않는다', async () => {
    const { run, sent } = setup({}, { ...listPage, tables: [table, { ...table, ref: 'f0e11', name: '둘째' }] })
    expect(await finished(run({ do: 'click', row: 1 }))).toMatchObject({ ok: false, reason: expect.stringContaining('여럿') })
    expect(sent).toEqual([])
  })

  it('중간에 읽은 화면을 결과와 함께 준다', async () => {
    const pages = [listPage, basic]
    const { run } = setup({ page: async () => pages.shift() ?? basic })
    expect(await finished(run({ do: 'read', filter: 'A' }, { do: 'read' }))).toEqual({
      ok: true,
      reads: [
        { step: 1, page: listPage, filter: 'A' },
        { step: 2, page: basic }
      ]
    })
  })
})
