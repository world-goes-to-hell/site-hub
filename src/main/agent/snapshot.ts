/** DOMSnapshot.captureSnapshot({ computedStyles: ['cursor'] })의 답에서 쓰는 부분. 글자는 strings의 번호다. */
export interface Snapshot {
  readonly documents: readonly SnapshotDocument[]
  readonly strings: readonly string[]
}

interface SnapshotDocument {
  readonly frameId: number
  readonly nodes: {
    readonly parentIndex?: readonly number[]
    readonly nodeName?: readonly number[]
    readonly nodeValue?: readonly number[]
    readonly backendNodeId?: readonly number[]
    readonly isClickable?: { readonly index: readonly number[] }
  }
  readonly layout: {
    readonly nodeIndex: readonly number[]
    readonly styles: readonly (readonly number[])[]
  }
}

/** 클릭을 한곳에서 받는 큰 영역은 누를 대상이 아니다. */
const TEXT_LIMIT = 200
const PAGE_TAGS: ReadonlySet<string> = new Set(['HTML', 'BODY', '#document', '#text'])

function clickablesIn(document: SnapshotDocument, strings: readonly string[]): Map<number, string> {
  const { parentIndex = [], nodeName = [], nodeValue = [], backendNodeId = [], isClickable } = document.nodes
  const { nodeIndex, styles } = document.layout
  const shown = new Set(nodeIndex)
  const pointers = new Set(nodeIndex.filter((_node, at) => strings[styles[at]?.[0]] === 'pointer'))
  const found = [
    ...(isClickable?.index ?? []).filter((node) => shown.has(node)),
    ...[...pointers].filter((node) => !pointers.has(parentIndex[node]))
  ].filter((node) => !PAGE_TAGS.has(strings[nodeName[node]]))
  const texts = new Map<number, readonly string[]>(found.map((node) => [node, []]))
  nodeIndex.forEach((node) => {
    const text = strings[nodeName[node]] === '#text' ? (strings[nodeValue[node]] ?? '') : ''
    if (!text.trim()) return
    for (let at = parentIndex[node]; at >= 0; at = parentIndex[at]) {
      const known = texts.get(at)
      if (known) texts.set(at, [...known, text.trim()])
    }
  })
  return new Map(
    [...texts].flatMap(([node, parts]) => {
      const text = parts.join(' ')
      return text.length > TEXT_LIMIT ? [] : [[backendNodeId[node], text] as const]
    })
  )
}

/** 머리글 영역(thead) 안의 행. 칸이 th가 아니어도 데이터가 아니다. */
function headersIn({ nodes }: SnapshotDocument, strings: readonly string[]): ReadonlySet<number> {
  const { parentIndex = [], nodeName = [], backendNodeId = [] } = nodes
  const isTag = (node: number, tag: string): boolean => strings[nodeName[node]] === tag
  return new Set(
    backendNodeId.filter((_id, node) => isTag(node, 'TR') && isTag(parentIndex[node], 'THEAD'))
  )
}

/** frame마다, 머리글 영역에 있는 행의 노드. */
export function headersOf({
  documents,
  strings
}: Snapshot): ReadonlyMap<string, ReadonlySet<number>> {
  return new Map(
    documents.map((document) => [strings[document.frameId], headersIn(document, strings)])
  )
}

/** frame마다, 클릭 처리가 있거나 손 모양 커서인 보이는 노드와 그 글자. */
export function clickablesOf({
  documents,
  strings
}: Snapshot): ReadonlyMap<string, ReadonlyMap<number, string>> {
  return new Map(
    documents.map((document) => [strings[document.frameId], clickablesIn(document, strings)])
  )
}
