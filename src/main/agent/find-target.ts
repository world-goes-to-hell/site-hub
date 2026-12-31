import type { RowClick } from '../../shared/agent-tools'
import type { Element, Page, Table } from './page-reader'

const CANDIDATE_LIMIT = 10
const REF = /^f\d+e\d+$/
export const isRef = (target: string): boolean => REF.test(target.trim())
export const MOVED = '화면이 바뀌었습니다. 다시 읽으세요.'
const CHANGED = '이 요소의 내용이 읽은 뒤에 바뀌었습니다. 맞는지 확인하고 다시 보내세요.'

export interface StepFailure {
  readonly ok: false
  readonly reason: string
  readonly candidates?: readonly string[]
}
export const refuse = (reason: string): StepFailure => ({ ok: false, reason })
export const squash = (text: string): string => text.replace(/\s+/g, ' ').trim()
export const describe = ({ ref, role, name }: Element): string => `${ref} ${role} "${name}"`
/** ref가 같아도 내용이 바뀌었는지 볼 때 견준다. */
export const titleOf = ({ role, name }: Element): string => `${role} ${name}`
/** 답에 적힌 내용 그대로인 요소의 ref와 제목. 그 뒤에 바뀐 요소는 AI가 본 것이 아니다. */
export function titlesIn(
  text: string,
  elements: readonly Element[]
): readonly (readonly [string, string])[] {
  const lines = text.split('\n')
  const refs = new Set(lines.map((line) => line.split(' ', 1)[0]))
  const isShown = (element: Element): boolean =>
    lines.some(
      (line) => line === `${element.ref} ${titleOf(element)}` || line.startsWith(describe(element))
    )
  return elements
    .filter((element) => refs.has(element.ref) && isShown(element))
    .map((element) => [element.ref, titleOf(element)] as const)
}
const listed = (elements: readonly Element[]): readonly string[] =>
  elements.slice(0, CANDIDATE_LIMIT).map(describe)

/** 버튼을 감싼 영역이나 링크를 담은 제목처럼, 누를 요소와 이름이 같은 것은 뺀다. */
function withoutWrappers(found: readonly Element[]): readonly Element[] {
  const clear = found.filter(({ role }) => role !== 'clickable' && role !== 'heading')
  return clear.length > 0 ? clear : found
}

export function findTarget(
  elements: readonly Element[],
  target: string,
  seen: ReadonlyMap<string, string> = new Map()
): { ok: true; value: Element } | StepFailure {
  const wanted = squash(target)
  if (REF.test(wanted)) {
    const found = elements.find(({ ref }) => ref === wanted)
    if (!found) return refuse(MOVED)
    const known = seen.get(wanted) ?? titleOf(found)
    return known === titleOf(found)
      ? { ok: true, value: found }
      : { ...refuse(CHANGED), candidates: listed([found]) }
  }
  const byRole = elements.filter((element) => titleOf(element) === wanted)
  const found =
    byRole.length > 0 ? byRole : withoutWrappers(elements.filter(({ name }) => name === wanted))
  if (found.length === 1) return { ok: true, value: found[0] }
  if (found.length > 1) {
    return {
      ...refuse(`'${wanted}'에 맞는 요소가 ${found.length}개입니다. ref로 고르세요.`),
      candidates: listed(found)
    }
  }
  const word = wanted.slice(wanted.indexOf(' ') + 1)
  const near = elements.filter(({ name }) => name.includes(word) || name.includes(wanted))
  return {
    ...refuse(`'${wanted}'에 맞는 요소가 없습니다.`),
    ...(near.length > 0 ? { candidates: listed(near) } : {})
  }
}

const isNamed = (element: Element, wanted: string): boolean =>
  element.name === wanted || titleOf(element) === wanted

/** 캡처할 요소. 이름이 맞는 것이 없으면 그 글자를 담은 가장 작은 요소를 고른다. 누를 요소에는 쓰지 않는다. */
export function findShown(
  elements: readonly Element[],
  target: string,
  seen?: ReadonlyMap<string, string>
): { ok: true; value: Element } | StepFailure {
  const found = findTarget(elements, target, seen)
  const isKnown = elements.some((element) => isNamed(element, squash(target)))
  if (found.ok || isKnown || isRef(target)) return found
  const [smallest] = elements
    .filter(({ name }) => name.includes(squash(target)))
    .toSorted((a, b) => a.name.length - b.name.length)
  return smallest ? { ok: true, value: smallest } : found
}

const NO_TABLE: Table = {
  ref: '',
  frameKey: '',
  nodeId: 0,
  role: 'table',
  name: '',
  rows: 0,
  rowRefs: []
}

export function findTable(
  tables: readonly Table[],
  target: string | undefined
): { ok: true; value: Table } | StepFailure {
  if (target === undefined) {
    if (tables.length <= 1) return { ok: true, value: tables[0] ?? NO_TABLE }
    const candidates = tables
      .slice(0, CANDIDATE_LIMIT)
      .map((table) => `${describe(table)} ${table.rows}행`)
    return { ...refuse('화면에 표가 여럿입니다. target으로 표를 고르세요.'), candidates }
  }
  const found = findTarget(tables, target)
  if (!found.ok) {
    // 표의 이름에는 열 이름까지 붙어 길 때가 많다.
    const word = squash(target).replace(/^table /, '')
    const near = isRef(target) ? [] : tables.filter(({ name }) => name.includes(word))
    return near.length === 1 ? { ok: true, value: near[0] } : found
  }
  return { ok: true, value: tables.find(({ ref }) => ref === found.value.ref) ?? NO_TABLE }
}

/** 표의 N번째 행이나, 그 안의 요소. target의 'link 1' 꼴은 행 안의 첫 링크다. */
export function findInRow(
  { tables, elements }: Page,
  { row, table, target }: Pick<RowClick, 'row' | 'table' | 'target'>,
  seen?: ReadonlyMap<string, string>
): { ok: true; value: Element } | StepFailure {
  const found = findTable(tables, table)
  if (!found.ok) return found
  const { rows, rowRefs } = found.value
  const line = elements.find(({ ref }) => ref === rowRefs[row - 1])
  if (!line) return refuse(`표의 행이 ${rows}개입니다.`)
  if (target === undefined) return { ok: true, value: line }
  const inner = elements.filter((element) => element.row === line.ref)
  const named = findTarget(inner, target, seen)
  if (isRef(target)) return named
  const [, role, order] = /^(\S+) (\d+)$/.exec(squash(target)) ?? []
  const ordered = role ? inner.filter((element) => element.role === role)[Number(order) - 1] : undefined
  // 'link 1'은 첫 링크일 수도, 이름이 1인 링크일 수도 있다.
  const others = inner.filter((element) => isNamed(element, squash(target)) && element !== ordered)
  if (ordered && others.length === 0) return { ok: true, value: ordered }
  if (!ordered && named.ok) return named
  return { ...refuse(`${row}번째 행에서 '${squash(target)}'을 하나로 고를 수 없습니다.`), candidates: listed(inner) }
}
