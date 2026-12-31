import { describe, expect, it } from 'vitest'
import { clickablesOf, headersOf, type Snapshot } from './snapshot'

interface Node {
  readonly tag: string
  readonly parent: number
  readonly text?: string
  readonly click?: boolean
  readonly cursor?: string
  readonly hidden?: boolean
}

function snapshotOf(nodes: readonly Node[]): Snapshot {
  const strings: string[] = []
  const index = (text: string): number => strings.push(text) - 1
  const shown = nodes.flatMap(({ hidden }, at) => (hidden ? [] : [at]))
  return {
    documents: [
      {
        frameId: index('A'),
        nodes: {
          parentIndex: nodes.map(({ parent }) => parent),
          nodeName: nodes.map(({ tag }) => index(tag)),
          nodeValue: nodes.map(({ text }) => (text === undefined ? -1 : index(text))),
          backendNodeId: nodes.map((_node, at) => at + 100),
          isClickable: { index: nodes.flatMap(({ click }, at) => (click ? [at] : [])) }
        },
        layout: {
          nodeIndex: shown,
          styles: shown.map((at) => [index(nodes[at].cursor ?? 'auto')])
        }
      }
    ],
    strings
  }
}

const read = (...nodes: Node[]): unknown => [...(clickablesOf(snapshotOf(nodes)).get('A') ?? [])]

describe('clickablesOf', () => {
  it('클릭 처리가 있는 요소와 안의 글자를 준다', () => {
    expect(
      read(
        { tag: 'BODY', parent: -1, click: true },
        { tag: 'DIV', parent: 0, click: true },
        { tag: 'SPAN', parent: 1 },
        { tag: '#text', parent: 2, text: ' 상세 ' },
        { tag: '#text', parent: 1, text: '보기' }
      )
    ).toEqual([[101, '상세 보기']])
  })

  it('손 모양 커서는 물려받으므로 맨 바깥 요소만 준다', () => {
    expect(
      read(
        { tag: 'BODY', parent: -1 },
        { tag: 'DIV', parent: 0, cursor: 'pointer' },
        { tag: 'SPAN', parent: 1, cursor: 'pointer' },
        { tag: '#text', parent: 2, text: '메뉴', cursor: 'pointer' }
      )
    ).toEqual([[101, '메뉴']])
  })

  it('보이지 않는 요소와 화면 전체를 감싼 요소는 뺀다', () => {
    expect(
      read(
        { tag: 'BODY', parent: -1 },
        { tag: 'DIV', parent: 0, click: true, hidden: true },
        { tag: 'DIV', parent: 0, click: true },
        { tag: '#text', parent: 2, text: '가'.repeat(300) }
      )
    ).toEqual([])
  })
})

describe('headersOf', () => {
  it('머리글 영역의 행만 준다', () => {
    const table = [
      { tag: 'TABLE', parent: -1 },
      { tag: 'THEAD', parent: 0 },
      { tag: 'TR', parent: 1 },
      { tag: 'TBODY', parent: 0 },
      { tag: 'TR', parent: 3 }
    ]
    expect([...(headersOf(snapshotOf(table)).get('A') ?? [])]).toEqual([102])
  })
})
