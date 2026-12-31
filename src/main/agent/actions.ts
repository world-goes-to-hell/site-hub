import type { AgentStep, Point, RowClick, RowRange } from '../../shared/agent-tools'
import type { Result } from '../../shared/types'
import {
  findInRow,
  findTable,
  findTarget,
  isRef,
  MOVED,
  refuse,
  squash,
  type StepFailure
} from './find-target'
import type { Element, Page } from './page-reader'

export const ACT_LIMIT_MS = 30_000
const FIND_LIMIT_MS = 5000
const WAIT_LIMIT_MS = 10_000
const POLL_MS = 60

/** 아무것도 보내지 않고 그만뒀다. 다른 Error는 이미 보낸 뒤일 수 있다. */
export class NotSentError extends Error {}

/** 입력을 보내기 직전에 부른다. 이제 보낼 수 없으면 NotSentError로 실패한다. */
export type Sure = () => Promise<void>

/** 화면에 실제로 보내는 입력. 할 수 없으면 이유를 적은 Error로 실패한다. */
export interface PageInput {
  /** 요소를 보이는 곳으로 옮기고, 누를 자리를 창의 좌표로 돌려준다. */
  locate(element: Element): Promise<Point>
  /** 그 자리를 누르면 입력을 받을 frame. */
  frameAt(point: Point): Promise<string | null>
  /** 키를 누르면 입력을 받을 frame. */
  focusedFrame(): Promise<string | null>
  /** 입력칸을 고르고 안의 글자를 모두 선택한다. */
  focus(element: Element): Promise<void>
  /** 누를 때마다 sure를 부른다. */
  mouse(point: Point, count: 1 | 2, sure: Sure): Promise<void>
  /** 넣은 값이 다르면 실패한다. */
  type(element: Element, text: string, sure: Sure): Promise<void>
  choose(element: Element, value: string, sure: Sure): Promise<void>
  press(key: string): Promise<void>
  /** 다음에 뜨는 확인 창에서 확인을 누를지 정한다. */
  acceptDialogs(accept: boolean): void
  /** 입력으로 시작한 화면 이동과 요청이 끝나기를 기다린다. 끝나지 않으면 false다. */
  settle(): Promise<boolean>
}

export interface ActDeps {
  page(): Promise<Page>
  /** 지금 주소로 그 frame과 바깥 화면을 조작해도 되는지 본다. */
  check(frameKey: string): Promise<Result<null>>
  readonly input: PageInput
  stopped(): boolean
  now(): number
  /** AI가 본 ref와 그때의 '역할 이름'. */
  readonly seen?: ReadonlyMap<string, string>
}

/** step은 1부터 센다. */
export type ActResult = ({ readonly ok: true } | (StepFailure & { readonly step: number })) & {
  /** 결과를 그대로 믿으면 안 되는 이유. */
  readonly remarks?: readonly string[]
  readonly reads?: readonly ReadOut[]
}

/** read 동작에서 본 화면. */
export interface ReadOut {
  readonly step: number
  readonly page: Page
  readonly filter?: string
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const PARTIAL = '화면의 일부를 읽지 못해, 없는지 확인할 수 없습니다. 다시 시도하세요.'
const STALE_ROWS =
  '앞 동작의 요청이 끝나지 않아, 표가 아직 옛 결과일 수 있습니다. 새 결과를 wait나 expect로 확인한 뒤 행을 고르세요.'
const MAYBE_SENT = '입력은 이미 실행되었을 수 있습니다. 다시 보내기 전에 화면에서 확인하세요.'
const BLOCKED = '막힌 화면이라 확인할 수 없습니다.'
const UNSETTLED = '동작으로 시작된 요청이 아직 끝나지 않았습니다. 결과가 더 바뀔 수 있습니다.'
const OK = { ok: true } as const
/** 조건이 맞았다. isOld면 앞 동작을 하기 전에도 맞던 조건이다. */
interface Met {
  readonly ok: true
  readonly isOld: boolean
}

class Runner {
  private readonly deadline: number
  /** 마지막 입력을 보내기 전의 화면. */
  private before: Page | null = null
  private remarks: readonly string[] = []
  private reads: readonly ReadOut[] = []
  /** 앞 동작의 요청이 끝나지 않아, 표가 바뀔 수 있다. */
  private isUnsettled = false

  constructor(private readonly deps: ActDeps) {
    this.deadline = deps.now() + ACT_LIMIT_MS
  }

  async run(steps: readonly AgentStep[]): Promise<ActResult> {
    try {
      return await this.runAll(steps)
    } finally {
      this.deps.input.acceptDialogs(false)
    }
  }

  private async runAll(steps: readonly AgentStep[]): Promise<ActResult> {
    for (const [index, step] of steps.entries()) {
      const done = this.halted() ?? (await this.step(step, index + 1))
      if (!done.ok) return this.marked({ ...done, step: index + 1 })
      if (done.isOld) {
        this.remark(
          `${index + 1}번째 조건은 앞 동작을 하기 전에도 맞았습니다. 그 동작의 결과인지는 알 수 없습니다.`
        )
      }
    }
    return this.marked(OK)
  }

  private remark(text: string): void {
    if (!this.remarks.includes(text)) this.remarks = [...this.remarks, text]
  }

  private marked(result: ActResult): ActResult {
    return {
      ...result,
      ...(this.remarks.length > 0 ? { remarks: this.remarks } : {}),
      ...(this.reads.length > 0 ? { reads: this.reads } : {})
    }
  }

  private halted(): StepFailure | null {
    if (this.deps.stopped()) return refuse('사용자가 AI 조작을 중지했습니다.')
    if (this.deps.now() >= this.deadline) return refuse('30초가 지나 멈췄습니다. 나누어 보내세요.')
    return null
  }

  private async step(
    step: AgentStep,
    number: number
  ): Promise<{ ok: true; isOld?: boolean } | StepFailure> {
    try {
      // 앞의 클릭에 준 허락을 뒤에 뜬 다른 확인 창에 쓰지 않는다.
      this.deps.input.acceptDialogs('accept' in step && step.accept === true)
      if (step.do === 'read') {
        const { filter } = step
        const page = await this.deps.page()
        this.reads = [...this.reads, { step: number, page, ...(filter ? { filter } : {}) }]
        return OK
      }
      if (step.do === 'wait' || step.do === 'expect') {
        const met = await (step.do === 'wait'
          ? this.wait(step.text, step.gone ?? false)
          : this.expect(step))
        if (met.ok && !met.isOld) this.isUnsettled = false
        return met
      }
      if ('row' in step && this.isUnsettled) return refuse(STALE_ROWS)
      const done = await this.perform(step)
      if (done.ok) this.isUnsettled = !(await this.settled())
      if (this.isUnsettled) this.remark(UNSETTLED)
      return done
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error))
    }
  }

  private settled(): Promise<boolean> {
    return this.deps.input.settle().catch((error: Error) => {
      throw new Error(`${error.message} ${MAYBE_SENT}`)
    })
  }

  private async perform(
    step: Exclude<AgentStep, { do: 'wait' | 'expect' | 'read' }>
  ): Promise<{ ok: true } | StepFailure> {
    const { input } = this.deps
    if (step.do === 'press' || 'at' in step) this.before = await this.deps.page()
    if (step.do === 'press') {
      const focused = await input.focusedFrame()
      return this.permitted(focused, async (sure) => {
        await sure()
        if ((await input.focusedFrame()) !== focused) throw new NotSentError(MOVED)
        await input.press(step.key)
      })
    }
    if ('at' in step) {
      const count = step.do === 'click' ? 1 : 2
      return this.click(await input.frameAt(step.at), step.at, count)
    }
    const found = await ('row' in step ? this.findRow(step) : this.find(step.target))
    if (!found.ok) return found
    const element = found.value
    // 화면을 움직이거나 포커스를 주는 것도 조작이다.
    const allowed = await this.deps.check(element.frameKey)
    if (!allowed.ok) return allowed
    if (step.do === 'fill') {
      await input.focus(element)
      return this.permitted(element.frameKey, (sure) => input.type(element, step.value, sure))
    }
    if (step.do === 'select') {
      return this.permitted(element.frameKey, (sure) => input.choose(element, step.value, sure))
    }
    return this.click(element.frameKey, await input.locate(element), step.do === 'click' ? 1 : 2)
  }

  private click(
    frameKey: string | null,
    point: Point,
    count: 1 | 2
  ): Promise<{ ok: true } | StepFailure> {
    const { input } = this.deps
    return this.permitted(frameKey, (sure) =>
      input.mouse(point, count, async () => {
        await sure()
        if ((await input.frameAt(point)) !== frameKey) throw new NotSentError(MOVED)
      })
    )
  }

  /** 입력을 보내기 직전에 규칙을 확인한다. 확인과 입력 사이에 다른 일을 끼우지 않는다. */
  private async permitted(
    frameKey: string | null,
    send: (sure: Sure) => Promise<void>
  ): Promise<{ ok: true } | StepFailure> {
    if (frameKey === null) return refuse('입력을 받을 화면을 찾지 못했습니다.')
    const refusal = async (): Promise<StepFailure | null> => {
      const allowed = await this.deps.check(frameKey)
      return allowed.ok ? this.halted() : allowed
    }
    const refused = await refusal()
    if (refused) return refused
    try {
      await send(async () => {
        const late = await refusal()
        if (late) throw new NotSentError(late.reason)
      })
      return OK
    } catch (error) {
      if (error instanceof NotSentError) return refuse(error.message)
      return refuse(`${error instanceof Error ? error.message : String(error)} ${MAYBE_SENT}`)
    }
  }

  private findRow({ row, table, target }: RowClick): Promise<{ ok: true; value: Element } | StepFailure> {
    return this.poll(FIND_LIMIT_MS, (page) => {
      this.before = page
      const found = findInRow(page, { row, table, target }, this.deps.seen)
      return { isFinal: found.ok, answer: found }
    })
  }

  /** 앞의 동작으로 화면이 바뀌는 중일 수 있어, 이름으로 찾을 때는 잠시 기다린다. */
  private find(target: string): Promise<{ ok: true; value: Element } | StepFailure> {
    return this.poll(FIND_LIMIT_MS, (page) => {
      this.before = page
      const found = findTarget(page.elements, target, this.deps.seen)
      const isFinal = found.ok || isRef(target)
      return { isFinal, answer: found }
    })
  }

  private wait(text: string, gone: boolean): Promise<Met | StepFailure> {
    const late = gone ? '사라지지 않았습니다' : '나타나지 않았습니다'
    return this.until(WAIT_LIMIT_MS, (page) => {
      if (gone && page.isPartial) return refuse(PARTIAL)
      return shows(page, text) === !gone ? null : refuse(`기다린 글자 '${text}'가 ${late}.`)
    })
  }

  private expect(step: Extract<AgentStep, { do: 'expect' }>): Promise<Met | StepFailure> {
    return this.until(FIND_LIMIT_MS, (page) => {
      if ('text' in step) return shows(page, step.text) ? null : refuse(`화면에 '${step.text}'가 없습니다.`)
      if (page.isPartial && step.rows.max !== undefined) return refuse(PARTIAL)
      const found = findTable(page.tables, step.target)
      if (!found.ok) return found
      return isWithin(found.value.rows, step.rows)
        ? null
        : refuse(`표의 행이 ${found.value.rows}개입니다.`)
    })
  }

  /** 틀린 이유가 없어질 때까지 기다린다. */
  private until(
    limit: number,
    whyNot: (page: Page) => StepFailure | null
  ): Promise<Met | StepFailure> {
    return this.poll(limit, (page) => {
      // 로그인하는 동안 막힌 화면을 잠시 거칠 수 있어, 바로 실패하지 않는다.
      const failure = page.isBlocked ? refuse(BLOCKED) : whyNot(page)
      if (failure) return { isFinal: false, answer: failure }
      const isOld = this.before !== null && !this.before.isBlocked && whyNot(this.before) === null
      return { isFinal: true, answer: { ok: true, isOld } }
    })
  }

  private async poll<T extends { ok: true }>(
    limit: number,
    look: (page: Page) => { isFinal: boolean; answer: T | StepFailure }
  ): Promise<T | StepFailure> {
    const end = this.deps.now() + limit
    for (;;) {
      const { isFinal, answer } = look(await this.deps.page())
      if (isFinal || this.deps.now() >= end) return answer
      const halted = this.halted()
      if (halted) return halted
      await sleep(POLL_MS)
    }
  }
}

/** '1건'이 '11건'이나 '1,111건'의 일부와 맞지 않게, 수의 경계를 본다. */
function shows({ texts }: Page, wanted: string): boolean {
  const word = squash(wanted)
  const start = /^\d/.test(word) ? '(?<!\\d|\\d[.,])' : ''
  const end = /\d$/.test(word) ? '(?!\\d|[.,]\\d)' : ''
  const pattern = new RegExp(`${start}${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${end}`)
  return texts.some((text) => pattern.test(squash(text)))
}
const isWithin = (rows: number, { min = 0, max = Infinity }: RowRange): boolean =>
  rows >= min && rows <= max

/** 차례로 실행하고, 실패하면 거기서 멈춘다. 저장이 두 번 될 수 있어 다시 시도하지 않는다. */
export function runSteps(steps: readonly AgentStep[], deps: ActDeps): Promise<ActResult> {
  return new Runner(deps).run(steps)
}
