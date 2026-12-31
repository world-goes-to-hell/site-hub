import { describe, expect, it } from 'vitest'
import { clip, diffLines } from './lines'
import { buildPage, type AXNode, type FrameNodes } from './page-reader'

interface Shape {
  readonly role: string
  readonly name?: string
  readonly value?: string
  readonly flags?: readonly string[]
  readonly ignored?: boolean
  readonly kids?: readonly Shape[]
}

/** 앞에서부터 1, 2, 3…으로 번호를 붙인다. ref의 번호와 같다. */
function tree(root: Shape): AXNode[] {
  let last = 0
  const make = (shape: Shape): AXNode[] => {
    last += 1
    const id = last
    const kids = (shape.kids ?? []).map(make)
    const own: AXNode = {
      nodeId: String(id),
      backendDOMNodeId: id,
      ignored: shape.ignored ?? false,
      role: { value: shape.role },
      name: { value: shape.name ?? '' },
      ...(shape.value === undefined ? {} : { value: { value: shape.value } }),
      properties: (shape.flags ?? []).map((name) => ({ name, value: { value: true } })),
      childIds: kids.map(([first]) => first.nodeId)
    }
    return [own, ...kids.flat()]
  }
  return make(root)
}

const text = (name: string): Shape => ({ role: 'StaticText', name })
const cell = (name: string, ...kids: Shape[]): Shape => ({ role: 'cell', name, kids: [text(name), ...kids] })
const root = (...kids: Shape[]): Shape => ({ role: 'RootWebArea', flags: ['focusable'], kids })
const frame = (shape: Shape, extra: Partial<FrameNodes> = {}): FrameNodes => ({
  key: 'f0',
  access: 'control',
  ax: tree(shape),
  clickable: new Map(),
  ...extra
})
const page = (shape: Shape, extra?: Partial<FrameNodes>, secrets: readonly string[] = []) =>
  buildPage([frame(shape, extra)], secrets)

describe('buildPage', () => {
  it('요소를 ref, 역할, 이름, 값으로 적는다', () => {
    const { lines, elements } = page(
      root(
        { role: 'textbox', name: '이름', value: '김' },
        { role: 'button', name: '조회', kids: [text('조회')] }
      )
    )
    expect(lines).toEqual(['f0e2 textbox "이름" = "김"', 'f0e3 button "조회"'])
    expect(elements[1]).toEqual({ ref: 'f0e3', frameKey: 'f0', nodeId: 3, role: 'button', name: '조회' })
  })

  it('빈 label로 감싼 입력칸은 안내 글자를 이름으로 쓴다', () => {
    const [top, field] = tree(root({ role: 'textbox' }))
    const sources = [{ type: 'relatedElement', value: { value: '' } }, { type: 'placeholder', value: { value: '검색어 입력' } }]
    const ax = [top, { ...field, name: { value: '', sources } }]
    expect(buildPage([{ ...frame(root()), ax }], []).lines).toEqual(['f0e2 textbox "검색어 입력"'])
  })

  it('표는 한 행을 한 줄로 적고 행에도 ref를 준다', () => {
    const { lines, elements, tables } = page(
      root({
        role: 'table',
        kids: [
          { role: 'row', kids: [{ role: 'columnheader', name: '번호' }, { role: 'columnheader', name: '이름' }] },
          { role: 'row', kids: [cell('1000'), cell('김하나'), cell('대기', { role: 'button', name: '승인' })] }
        ]
      })
    )
    expect(lines).toEqual([
      'f0e2 table "" 1행',
      'f0e3 header 번호 | 이름',
      'f0e6 row 1000 | 김하나 | 대기',
      'f0e13 button "승인"'
    ])
    expect(elements.map(({ ref }) => ref)).toEqual(['f0e2', 'f0e3', 'f0e6', 'f0e13'])
    expect(tables.map((table) => table.rows)).toEqual([1])
  })

  it('화면 배치에 쓴 표는 안의 요소를 하나씩 적고, 칸이 하나인 행은 글자로 적는다', () => {
    const inner = { role: 'table', kids: [{ role: 'row', kids: [cell('결과가 없습니다')] }] }
    const layout = { role: 'LayoutTableCell', kids: [inner] }
    const side = { role: 'LayoutTableCell', kids: [{ role: 'button', name: '조회' }] }
    const { lines, tables } = page(
      root({ role: 'LayoutTable', kids: [{ role: 'LayoutTableRow', kids: [layout, side] }] })
    )
    expect(lines).toEqual(['text "결과가 없습니다"', 'f0e10 button "조회"'])
    expect(tables).toEqual([])
  })

  it('이어진 글자는 한 줄로 합치고, 이름에 이미 있는 글자는 되풀이하지 않는다', () => {
    const { lines } = page(
      root(
        { role: 'generic', kids: [text('총 '), { role: 'strong', kids: [text('3')] }, text('건')] },
        { role: 'link', name: '자세히', kids: [text('자세히')] }
      )
    )
    expect(lines).toEqual(['text "총 3건"', 'f0e7 link "자세히"'])
  })

  it('고르는 칸에는 고를 수 있는 항목을 함께 적는다', () => {
    const options = ['전체', '대기'].map((name) => ({ role: 'option', name }))
    const { lines, texts } = page(
      root({ role: 'combobox', name: '상태', value: '전체', kids: [{ role: 'MenuListPopup', kids: options }] })
    )
    expect(lines).toEqual(['f0e2 combobox "상태" = "전체" [전체, 대기]'])
    expect(texts.join()).not.toContain('대기')
  })

  it('무시된 노드가 사이에 있어도 고를 항목과 표의 칸을 읽는다', () => {
    const wrap = (...kids: Shape[]): Shape => ({ role: 'none', ignored: true, kids })
    const option = (name: string): Shape => ({ role: 'option', name })
    const group = { role: 'group', name: '묶음', kids: [wrap(option('완료'))] }
    const { lines, tables } = page(
      root(
        { role: 'combobox', name: '상태', kids: [{ role: 'MenuListPopup', kids: [wrap(option('전체'), group)] }] },
        { role: 'row', kids: [wrap(cell('1'), cell('김하나'))] }
      )
    )
    expect(lines[0]).toBe('f0e2 combobox "상태" [전체, 완료]')
    expect(lines[1]).toMatch(/row 1 \| 김하나$/)
    expect(tables.map((table) => table.rows)).toEqual([1])
  })

  it('표의 행과 그 안의 요소를 이어 준다', () => {
    const { tables, elements } = page(
      root({
        role: 'table',
        kids: [
          { role: 'row', kids: [{ role: 'columnheader', name: '번호' }, { role: 'columnheader', name: '이름' }] },
          { role: 'row', kids: [cell('1'), cell('가', { role: 'link', name: '상세' })] }
        ]
      })
    )
    const row = elements.find(({ role }) => role === 'row')
    expect(tables[0].rowRefs).toEqual([row?.ref])
    expect(elements.find(({ role }) => role === 'link')?.row).toBe(row?.ref)
  })

  it('머리글 칸이 아니어도 머리글 영역에 있는 행은 세지 않는다', () => {
    const shape = root({
      role: 'table',
      kids: [
        { role: 'row', kids: [cell('번호'), cell('이름')] },
        { role: 'row', kids: [cell('1'), cell('가')] }
      ]
    })
    const { lines, tables } = page(shape, { headers: new Set([3]) })
    expect(lines).toContain('f0e3 header 번호 | 이름')
    expect(tables[0]).toMatchObject({ rows: 1, rowRefs: ['f0e8'] })
  })

  it('표마다 줄을 적고 행을 따로 센다', () => {
    const row = (...names: string[]): Shape => ({ role: 'row', kids: names.map((name) => cell(name)) })
    const header = { role: 'columnheader', name: '번호', kids: [text('번호')] }
    const { lines, tables } = page(
      root(
        { role: 'table', kids: [row('이름', '조건')] },
        { role: 'table', name: '결과', kids: [{ role: 'row', kids: [header, header] }, row('1', '김'), row('2', '이')] },
        { role: 'table', name: '빈 표', kids: [{ role: 'row', kids: [header, header] }] }
      )
    )
    expect(tables.map(({ name, rows }) => [name, rows])).toEqual([['', 1], ['결과', 2], ['빈 표', 0]])
    expect(lines[0]).toMatch(/^f0e\d+ table "" 1행$/)
    expect(lines).toContainEqual(expect.stringMatching(/table "결과" 2행$/))
  })

  it('긴 행과 대화상자의 뒷부분도 빠뜨리지 않는다', () => {
    const cells = Array.from({ length: 30 }, (_, at) => cell(`아주 긴 칸의 내용 ${at}`))
    const long = Array.from({ length: 40 }, (_, at) => ({ role: 'paragraph', kids: [text(`안내 문구 ${at}입니다`)] }))
    const { lines, texts } = page(
      root({ role: 'row', kids: cells }, { role: 'dialog', kids: [...long, { role: 'paragraph', kids: [text('저장에 실패했습니다')] }] })
    )
    expect(lines.join()).toContain('아주 긴 칸의 내용 29')
    expect(lines.join()).toContain('저장에 실패했습니다')
    expect(texts.join()).toContain('아주 긴 칸의 내용 29')
  })

  it('제목과 탭 안의 링크와 버튼도 적는다', () => {
    const { lines } = page(
      root(
        { role: 'heading', name: '공지', kids: [{ role: 'link', name: '공지', kids: [text('공지')] }] },
        { role: 'tab', name: '목록 닫기', kids: [text('목록'), { role: 'button', name: '닫기' }] }
      )
    )
    expect(lines).toEqual([
      'f0e2 heading "공지"',
      'f0e3 link "공지"',
      'f0e5 tab "목록 닫기"',
      'f0e7 button "닫기"'
    ])
  })

  it('최상위 화면이 막혔는지 알려 준다', () => {
    expect(page(root()).isBlocked).toBe(false)
    expect(page(root(), { access: 'none' }).isBlocked).toBe(true)
  })

  it('입력칸의 값은 화면의 글자로 치지 않는다', () => {
    const { texts } = page(root({ role: 'textbox', name: '검색', value: '김하나' }, text('0건')))
    expect(texts).toEqual(['검색', '0건'])
  })

  it('비밀번호 칸의 값은 가린다', () => {
    const { lines } = page(
      root(
        { role: 'textbox', name: '비밀번호', value: '••••' },
        { role: 'textbox', name: '암호', value: 'abcd', flags: ['protected'] }
      )
    )
    expect(lines).toEqual(['f0e2 textbox "비밀번호" = "***"', 'f0e3 textbox "암호" = "***"'])
  })

  it('자동 입력한 비밀번호와 같은 글자는 어디에 있어도 가린다', () => {
    const secret = 'pa-ss1'
    const { lines, texts, elements } = page(
      root(
        text(`비밀번호는 ${secret}입니다`),
        { role: 'textbox', name: '암호', value: secret },
        { role: 'button', name: secret },
        { role: 'row', kids: [cell('a'), cell(secret)] }
      ),
      { clickable: new Map([[99, secret]]) },
      [secret]
    )
    expect(JSON.stringify([lines, texts, elements])).not.toContain(secret)
    expect(lines[0]).toBe('text "비밀번호는 ***입니다"')
  })

  it('막힌 화면은 요소 없이 한 줄만 적는다', () => {
    const blocked = frame(root({ role: 'button', name: '비밀' }), { key: 'f1', access: 'none' })
    const { lines, elements } = buildPage([frame(root(text('바깥'))), blocked], [])
    expect(lines).toEqual(['text "바깥"', '막힌 화면'])
    expect(elements).toEqual([])
  })

  it('접근성 정보가 없는 클릭 요소를 더하고, 이미 있는 요소와 겹치지 않는다', () => {
    const { lines } = page(
      root(
        { role: 'button', name: '조회', kids: [text('조회')] },
        { role: 'generic', kids: [text('펼치기')] }
      ),
      {
        clickable: new Map([
          [2, '조회'],
          [3, '조회'],
          [4, '펼치기'],
          [77, '메뉴']
        ])
      }
    )
    expect(lines).toEqual(['f0e2 button "조회"', 'f0e4 clickable "펼치기"', 'f0e77 clickable "메뉴"'])
  })

  it('숨긴 요소는 적지 않는다', () => {
    expect(page(root({ role: 'button', name: '숨김', ignored: true })).lines).toEqual([])
  })
})

describe('diffLines', () => {
  it('같은 줄의 개수도 비교한다', () => {
    expect(diffLines(['a', 'b', 'b'], ['b', 'b', 'b', 'c'])).toEqual({
      added: ['b', 'c'],
      removed: 1,
      isReopened: false
    })
  })
})

describe('clip', () => {
  const lines = ['가 1', '나 2', '가 3', '가 4']

  it('넘지 않으면 그대로 준다', () => {
    expect(clip(lines, 4)).toBe(lines.join('\n'))
  })

  it('찾은 줄만 주고, 넘치면 전체 수를 알린다', () => {
    expect(clip(lines, 2, '가')).toBe('가 1\n가 3\n… 3줄 중 2줄만 보냈습니다. read의 filter로 좁히세요.')
  })

  it('찾은 줄이 없으면 없다고 알린다', () => {
    expect(clip(lines, 2, '다')).toBe('(해당하는 줄이 없습니다)')
  })
})

describe('긴 글자', () => {
  it('가린 뒤에 자르므로 잘린 비밀번호가 남지 않는다', () => {
    const name = `${'가'.repeat(297)}pa-ss1`
    const { lines } = page(root(), { clickable: new Map([[9, name]]) }, ['pa-ss1'])
    expect(lines[0]).not.toContain('pa')
  })
})

describe('buildPage: 비밀번호와 읽지 못한 화면', () => {
  const shown = 'Secret!Pw@9'
  const field: Shape = { role: 'textbox', name: '비밀번호', value: shown, flags: ['protected'], kids: [text(shown)] }

  it('비밀번호 칸의 값은 그 칸을 담은 행과 제목에도 남기지 않는다', () => {
    const { lines } = page(
      root(
        { role: 'table', kids: [{ role: 'row', kids: [cell('비밀번호'), { role: 'cell', kids: [field] }] }] },
        { role: 'heading', name: `확인 ${shown}`, kids: [text('확인'), field] }
      ),
      { clickable: new Map([[99, `눌러서 ${shown}`]]) }
    )
    expect(lines.join('\n')).not.toContain('Secret')
    expect(lines).toContain('f0e3 row 비밀번호 | ***')
  })

  it('숫자 비밀번호는 다른 수의 일부를 가리지 않는다', () => {
    const { texts } = page(root(text('합계 512345원, 번호 1234')), {}, ['1234'])
    expect(texts).toEqual(['합계 512345원, 번호 ***'])
  })

  it('읽지 못한 화면이 있으면 알려 준다', () => {
    const lost: FrameNodes = { ...frame(root()), key: 'f1', access: 'none', isUnread: true }
    expect(buildPage([frame(root()), lost], []).isPartial).toBe(true)
    expect(buildPage([frame(root()), { ...lost, isUnread: false }], []).isPartial).toBe(false)
  })
})
