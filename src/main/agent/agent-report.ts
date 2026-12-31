import { maskText, maskUrl } from '../../shared/report-text'
import type { ActResult, ReadOut } from './actions'
import { clip, diffLines } from './lines'
import { maskSecrets } from './page-reader'

const READ_LIMIT = 300
const CHANGE_LIMIT = 60
const NOTE_LIMIT = 500
const REOPENED =
  '화면이 새로 열렸습니다(일부일 수 있음). 새로 열린 화면에서는 앞의 ref를 쓸 수 없습니다. 그대로인 요소는 적지 않았으니 이름으로 고르세요.'

/** 확인 창, 오류, 막은 일처럼 화면 밖에서 생긴 일 한 줄. 토큰과 주소의 값을 가린다. */
export function noteText(kind: string, text: string, secrets: readonly string[] = []): string {
  // 자른 뒤에 가리면 잘린 비밀번호가 남는다.
  return `${kind}: ${maskText(maskSecrets(text, secrets)).replace(/\s+/g, ' ').trim().slice(0, NOTE_LIMIT)}`
}

interface Shown {
  readonly url: string
  readonly notes: readonly string[]
  /** 이 화면에 자동 입력한 비밀번호. 어디에 있든 가린다. */
  readonly secrets: readonly string[]
}

/** 줄 앞의 ref는 AI가 다시 쓸 이름이므로 가리지 않는다. */
const joined = (parts: readonly string[], secrets: readonly string[]): string =>
  parts
    .join('\n')
    .split('\n')
    .map((line) => {
      const ref = /^f\d+e\d+(?= )/.exec(line)?.[0] ?? ''
      return `${ref}${maskSecrets(line.slice(ref.length), secrets)}`
    })
    .join('\n')

const addressLine = (url: string): string => `주소: ${maskUrl(url)}`

export function pageReport({
  url,
  notes,
  secrets,
  lines,
  filter
}: Shown & { readonly lines: readonly string[]; readonly filter?: string }): string {
  return joined([addressLine(url), ...notes, clip(lines, READ_LIMIT, filter)], secrets)
}

interface Told {
  readonly text: readonly string[]
  /** 마지막으로 알린 화면. */
  readonly lines: readonly string[]
  readonly step: number
  readonly isReopened: boolean
}

/** 거르지 않은 read는 앞에 알린 화면에서 바뀐 줄만 적는다. */
function readOuts(reads: readonly ReadOut[], before: readonly string[]): Told {
  const start: Told = { text: [], lines: before, step: 0, isReopened: false }
  return reads.reduce((told, { step, page: { lines }, filter }) => {
    if (filter) {
      const text = [`${step}번째 동작에서 읽은 줄:`, clip(lines, CHANGE_LIMIT, filter)]
      return { ...told, text: [...told.text, ...text] }
    }
    const { added, isReopened } = diffLines(told.lines, lines)
    const text =
      added.length > 0
        ? [`${step}번째 동작까지 새로 나온 줄:`, clip(added, CHANGE_LIMIT)]
        : [`${step}번째 동작까지 새로 나온 줄이 없습니다.`]
    return { text: [...told.text, ...text], lines, step, isReopened: told.isReopened || isReopened }
  }, start)
}

function outcome(result: ActResult, seen: readonly string[]): readonly string[] {
  const { remarks = [] } = result
  if (result.ok) return ['모든 동작을 마쳤습니다.', ...remarks, ...seen]
  const { step, reason, candidates = [] } = result
  return [
    `${step}번째 동작에서 멈췄습니다: ${reason}`,
    ...(candidates.length > 0 ? ['후보:', ...candidates] : []),
    ...remarks,
    ...seen
  ]
}

export function actReport({
  url,
  notes,
  secrets,
  result,
  before,
  after
}: Shown & {
  readonly result: ActResult
  readonly before: readonly string[]
  /** 동작 뒤에 화면을 읽지 못했으면 null이다. */
  readonly after: readonly string[] | null
}): string {
  const told = readOuts(result.reads ?? [], before)
  const { added, removed, isReopened } = diffLines(told.lines, after ?? told.lines)
  const since = told.step > 0 ? `${told.step}번째 동작 뒤에 ` : ''
  const changes = added.length > 0 ? [clip(added, CHANGE_LIMIT)] : []
  return joined(
    [
      ...outcome(result, told.text),
      addressLine(url),
      ...notes,
      ...(told.isReopened || isReopened ? [REOPENED] : []),
      after === null
        ? '동작을 마친 뒤 화면을 읽지 못했습니다. 같은 동작을 다시 보내기 전에 read로 확인하세요.'
        : `${since}새로 나온 줄 ${added.length}개, 사라진 줄 ${removed}개`,
      ...changes
    ],
    secrets
  )
}
