import type { Cdp } from './cdp'

/** DOM.getDocument와 DOM.describeNode가 주는 노드에서 쓰는 부분. */
export interface DomNode {
  readonly nodeName: string
  readonly backendNodeId: number
  /** 문서와, iframe처럼 화면을 담은 요소에만 있다. */
  readonly frameId?: string
  readonly shadowRootType?: string
  /** ::before처럼 CSS로 그린 것에만 있다. */
  readonly pseudoType?: string
  readonly pseudoElements?: readonly DomNode[]
  readonly children?: readonly DomNode[]
  readonly shadowRoots?: readonly DomNode[]
  readonly contentDocument?: DomNode
}

export const nodesIn = (node: DomNode): readonly DomNode[] => [
  node,
  ...[...(node.children ?? []), ...(node.shadowRoots ?? [])].flatMap(nodesIn),
  ...(node.contentDocument ? nodesIn(node.contentDocument) : [])
]

export async function documentOf(cdp: Cdp, sessionId?: string): Promise<DomNode> {
  const params = { depth: -1, pierce: true }
  return (await cdp.send<{ root: DomNode }>('DOM.getDocument', params, sessionId)).root
}

/** ::before처럼 CSS로 그린 것은 스크립트에서 다룰 수 없어, 그것을 그린 요소를 찾는다. */
export async function ownerOfPseudo(
  cdp: Cdp,
  backendNodeId: number,
  sessionId?: string
): Promise<number> {
  const owner = nodesIn(await documentOf(cdp, sessionId)).find(({ pseudoElements }) =>
    pseudoElements?.some((each) => each.backendNodeId === backendNodeId)
  )
  return owner?.backendNodeId ?? backendNodeId
}
