const REF = /^(f\d+)e\d+ /
/** 조회 결과는 앞 화면과 같더라도 언제나 적는다. */
const RESULT = /^\S+ (?:table|header|row) /

const frameOf = (line: string): string | null => REF.exec(line)?.[1] ?? null
const framesIn = (lines: readonly string[]): ReadonlySet<string | null> => new Set(lines.map(frameOf))

const countOf = (lines: readonly string[]): Map<string, number> =>
  lines.reduce((counts, line) => counts.set(line, (counts.get(line) ?? 0) + 1), new Map())

/** 다른 쪽에 없는 문서의 요소는 ref를 빼고 견준다. */
const keysOf = (lines: readonly string[], others: ReadonlySet<string | null>): readonly string[] =>
  lines.map((line) =>
    others.has(frameOf(line)) || RESULT.test(line) ? line : line.replace(REF, '')
  )

/** before보다 늘어난 줄. 같은 줄이 여러 번 나오면 늘어난 개수만큼이다. */
function extraLines(
  before: readonly string[],
  after: readonly string[],
  lines: readonly string[]
): string[] {
  const left = countOf(before)
  return lines.filter((_line, at) => {
    const count = left.get(after[at]) ?? 0
    left.set(after[at], count - 1)
    return count <= 0
  })
}

export interface Changes {
  readonly added: readonly string[]
  readonly removed: number
  /** 다른 문서가 열려 앞의 ref를 쓸 수 없다. */
  readonly isReopened: boolean
}

export function diffLines(before: readonly string[], after: readonly string[]): Changes {
  const [old, now] = [framesIn(before), framesIn(after)]
  const [from, to] = [keysOf(before, now), keysOf(after, old)]
  return {
    added: extraLines(from, to, after),
    removed: extraLines(to, from, before).length,
    isReopened: [...now].some((key) => !old.has(key)) && [...old].some((key) => key !== null && !now.has(key))
  }
}

export function clip(lines: readonly string[], limit: number, filter?: string): string {
  const found = filter ? lines.filter((line) => line.includes(filter)) : lines
  if (found.length === 0) return filter ? '(해당하는 줄이 없습니다)' : '(빈 화면입니다)'
  if (found.length <= limit) return found.join('\n')
  const note = `… ${found.length}줄 중 ${limit}줄만 보냈습니다. read의 filter로 좁히세요.`
  return [...found.slice(0, limit), note].join('\n')
}
