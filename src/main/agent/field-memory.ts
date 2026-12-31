import { isProtected, type AXNode, type FrameNodes } from './page-reader'

/** 이보다 짧으면 비밀번호의 일부인지 알 수 없다. */
const MIN_OVERLAP = 4

const asProtected = (node: AXNode): AXNode => ({
  ...node,
  properties: [...(node.properties ?? []), { name: 'protected', value: { value: true } }]
})
const valueOf = (node: AXNode): string => String(node.value?.value ?? '')
/** 브라우저가 점으로 바꾼 칸. 별표는 사용자가 검색칸에 넣은 것일 수 있다. */
const isPassword = (node: AXNode): boolean => isProtected(node) && !/^\*+$/.test(valueOf(node))

function sharedStart(a: readonly string[], b: readonly string[]): number {
  const at = a.findIndex((letter, index) => letter !== b[index])
  return at === -1 ? a.length : at
}

/** 저장한 비밀번호가 들어 있거나, 앞이나 뒤의 절반 이상이 같다. */
function resembles(value: string, secret: string): boolean {
  if (secret.length < MIN_OVERLAP) return false
  if (value.includes(secret)) return true
  const [a, b] = [[...value], [...secret]]
  const shared = Math.max(sharedStart(a, b), sharedStart(a.toReversed(), b.toReversed()))
  return shared >= Math.max(MIN_OVERLAP, Math.ceil(b.length / 2))
}

export type FieldMemory = (
  frames: readonly FrameNodes[],
  secrets?: readonly string[]
) => readonly FrameNodes[]

/** '비밀번호 보기'로 종류가 바뀌거나 새로 만든 칸을 계속 비밀번호 칸으로 보게 한다. */
export function createFieldMemory(): FieldMemory {
  let known: ReadonlySet<string> = new Set()
  /** 비밀번호 칸이 있던 문서. */
  let forms: ReadonlySet<string> = new Set()
  return (frames, secrets = []) => {
    const idOf = (key: string, node: AXNode): string => `${key} ${node.backendDOMNodeId}`
    forms = new Set([...forms, ...frames.filter(({ ax }) => ax.some(isPassword)).map(({ key }) => key)])
    const found = frames.flatMap(({ key, ax }) =>
      ax
        .filter(
          (node) =>
            isPassword(node) ||
            (forms.has(key) && secrets.some((secret) => resembles(valueOf(node), secret)))
        )
        .map((node) => idOf(key, node))
    )
    known = new Set([...known, ...found])
    return frames.map((frame) => ({
      ...frame,
      ax: frame.ax.map((node) =>
        known.has(idOf(frame.key, node)) && !isProtected(node) ? asProtected(node) : node
      )
    }))
  }
}
