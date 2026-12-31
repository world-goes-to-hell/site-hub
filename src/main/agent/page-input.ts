import type { Point } from '../../shared/agent-tools'
import { NotSentError, type PageInput, type Sure } from './actions'
import type { Cdp, FrameInfo } from './cdp'
import type { Element } from './page-reader'
import { ownerOfPseudo, type DomNode } from './dom-tree'
import { keepsValue } from './field-value'
import {
  ACTIVE,
  CHOOSE,
  IS_ACTIVE,
  READ_VALUE,
  SELECT_ALL,
  SET_SPECIAL,
  WHY_BLOCKED
} from './page-scripts'
import type { Traffic } from './traffic'

const WORLD = 'site-hub-agent'
const SETTLE_MS = 60
const LOAD_LIMIT_MS = 10_000
const REQUEST_LIMIT_MS = 5000
/** 가운데를 누를 수 없을 때 차례로 눌러 볼 자리. 요소의 너비에 견준 비율이다. */
const SPOTS = [0.5, 0.1, 0.9, 0.3, 0.7]
const MOVED = '화면이 바뀌었습니다. 다시 읽으세요.'
const HIDDEN = '화면에 보이지 않는 요소입니다.'
const LOST = '칸이 포커스를 받지 않아 입력하지 못했습니다. 옆의 버튼이나 달력으로 고르는 칸일 수 있습니다.'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface Remote {
  readonly objectId?: string
  readonly value?: unknown
}

/** 자리를 눌렀을 때 입력을 받는 곳. */
interface Hit {
  readonly frame: FrameInfo
  readonly nodeId: number
}

const isClosed = (root: DomNode): boolean => root.shadowRootType === 'closed'
const holdsFrame = (node: DomNode): boolean =>
  node.frameId !== undefined ||
  [...(node.children ?? []), ...(node.shadowRoots ?? [])].some(holdsFrame)

interface KeyInfo {
  readonly key: string
  readonly code: string
  readonly windowsVirtualKeyCode: number
  readonly text?: string
}

const CODES: Readonly<Record<string, number>> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Escape: 27,
  Space: 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Delete: 46
}
const TEXTS: Readonly<Record<string, string>> = { Enter: '\r', Space: ' ' }

export function keyInfo(code: string): KeyInfo {
  const isFunction = /^F\d+$/.test(code)
  return {
    key: code === 'Space' ? ' ' : code,
    code,
    windowsVirtualKeyCode: isFunction ? 111 + Number(code.slice(1)) : CODES[code],
    ...(code in TEXTS ? { text: TEXTS[code] } : {})
  }
}

export interface PageInputHooks {
  readonly traffic: Traffic
  /** 최상위 화면이 열리는 중이다. */
  isLoading(): boolean
  /** 최상위 화면이나 iframe이 열리는 중이다. */
  isLoadingAny(): boolean
  acceptDialogs(accept: boolean): void
}

class CdpInput implements PageInput {
  /** 마지막 입력을 보내기 전까지 시작한 요청의 수. */
  private mark = 0

  constructor(
    private readonly cdp: Cdp,
    private readonly hooks: PageInputHooks
  ) {}

  acceptDialogs(accept: boolean): void {
    this.hooks.acceptDialogs(accept)
  }

  locate(element: Element): Promise<Point> {
    return this.place(element, false)
  }

  private async place(element: Element, isTyping: boolean): Promise<Point> {
    const frame = await this.frameOf(element)
    await this.scrollTo(element.nodeId, frame)
    const { quads } = await this.cdp
      .send<{ quads: readonly (readonly number[])[] }>(
        'DOM.getContentQuads',
        { backendNodeId: element.nodeId },
        frame.sessionId
      )
      .catch(() => ({ quads: [] }))
    const quad = quads.find((each) => each[0] !== each[4] && each[1] !== each[5])
    if (!quad) throw new Error(HIDDEN)
    const offset = await this.cdp.offsetOf(frame)
    const y = (quad[1] + quad[5]) / 2 + offset.y
    let reason = ''
    for (const spot of SPOTS) {
      const point = { x: quad[0] + (quad[4] - quad[0]) * spot + offset.x, y }
      const why = await this.whyBlocked(element, frame, point, isTyping)
      if (why === '') return point
      reason ||= why
    }
    throw new Error(reason)
  }

  private async whyBlocked(
    element: Element,
    frame: FrameInfo,
    point: Point,
    isTyping: boolean
  ): Promise<string> {
    const hit = await this.hitAt(point)
    if (!hit) return HIDDEN
    if (hit.frame.key !== frame.key) return '다른 화면에 가려져 누를 수 없습니다.'
    const objectId = await this.resolve(hit.nodeId, frame)
    return String(await this.callOn(element, frame, WHY_BLOCKED, [{ objectId }, { value: isTyping }]))
  }

  async frameAt(point: Point): Promise<string | null> {
    return (await this.hitAt(point))?.frame.key ?? null
  }

  async focusedFrame(): Promise<string | null> {
    const frames = await this.cdp.frames()
    let frame = frames[0]
    for (;;) {
      const objectId = await this.evaluate(frame, `(${ACTIVE})()`)
      if (!objectId) return frame.key
      const node = await this.describe({ objectId }, frame.sessionId)
      const inner = this.frameIn(node, frames)
      // 닫힌 shadow DOM의 안쪽은 볼 수 없다. 그 안에 다른 화면이 있으면 어디로 갈지 모른다.
      if (!inner) return (await this.hidesFrame(node, frame)) ? null : frame.key
      frame = inner
    }
  }

  private async hidesFrame(
    { shadowRoots, backendNodeId }: DomNode,
    { sessionId }: FrameInfo
  ): Promise<boolean> {
    if (!shadowRoots?.some(isClosed)) return false
    const node = await this.describe({ backendNodeId, depth: -1, pierce: true }, sessionId)
    return node.shadowRoots?.some((root) => isClosed(root) && holdsFrame(root)) ?? false
  }

  async focus(element: Element): Promise<void> {
    await this.place(element, true)
    const why = await this.callOn(element, await this.frameOf(element), SELECT_ALL)
    if (why !== '') throw new Error(String(why))
  }

  async mouse(point: Point, count: 1 | 2, sure: Sure): Promise<void> {
    const send = (type: string, extra: object = {}): Promise<unknown> =>
      this.cdp.send('Input.dispatchMouseEvent', { type, ...point, ...extra })
    await sure()
    this.begin()
    await send('mouseMoved')
    for (let clickCount = 1; clickCount <= count; clickCount += 1) {
      await sure().catch((error: Error) => {
        // 두 번째부터는 이미 한 번 눌렀다.
        throw clickCount === 1 ? error : new Error(`한 번만 눌렀습니다: ${error.message}`)
      })
      await send('mousePressed', { button: 'left', buttons: 1, clickCount })
      await send('mouseReleased', { button: 'left', clickCount })
    }
  }

  async type(element: Element, text: string, sure: Sure): Promise<void> {
    const frame = await this.frameOf(element)
    await sure()
    this.begin()
    const special = await this.callOn(element, frame, SET_SPECIAL, [{ value: text }])
    if (special === '') return
    if (special !== null) throw new NotSentError(String(special))
    const isActive = await this.callOn(element, frame, IS_ACTIVE)
    if (isActive !== true || (await this.focusedFrame()) !== frame.key) throw new NotSentError(LOST)
    await sure()
    if (text === '') await this.press('Delete', frame.sessionId)
    else await this.cdp.send('Input.insertText', { text }, frame.sessionId)
    await this.confirm(element, frame, text)
  }

  private async confirm(element: Element, frame: FrameInfo, text: string): Promise<void> {
    // 넣자마자 칸이 사라지거나 화면이 바뀌면 견줄 값이 없다.
    const read = await this.callOn(element, frame, READ_VALUE).catch(() => null)
    if (read === null) return
    const { type, value } = read as { type: string; value: string }
    if (keepsValue(text, value)) return
    const shown = type === 'password' ? '' : ` 지금 값: '${value.slice(0, 100)}'`
    throw new NotSentError(`넣은 값이 칸에 그대로 들어가지 않았습니다.${shown}`)
  }

  async choose(element: Element, value: string, sure: Sure): Promise<void> {
    await this.locate(element)
    await sure()
    this.begin()
    const why = await this.callOn(element, await this.frameOf(element), CHOOSE, [{ value }])
    if (why !== '') throw new NotSentError(String(why))
  }

  async press(code: string, sessionId?: string): Promise<void> {
    this.begin()
    const { text, ...key } = keyInfo(code)
    const down = text === undefined ? { type: 'rawKeyDown' } : { type: 'keyDown', text }
    await this.cdp.send('Input.dispatchKeyEvent', { ...down, ...key }, sessionId)
    await this.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key }, sessionId)
  }

  async settle(): Promise<boolean> {
    const start = Date.now()
    const isWaiting = (): boolean => {
      const limit = this.hooks.isLoading() ? LOAD_LIMIT_MS : REQUEST_LIMIT_MS
      return this.isBusy() && Date.now() - start < limit
    }
    // 답을 받은 뒤 화면을 그리거나 다음 요청을 보낼 시간을 준다.
    do await sleep(SETTLE_MS)
    while (isWaiting())
    if (Date.now() - start > SETTLE_MS * 2) await sleep(SETTLE_MS)
    return !this.isBusy()
  }

  private isBusy(): boolean {
    return this.hooks.isLoadingAny() || this.hooks.traffic.isBusy(this.mark)
  }

  private begin(): void {
    this.mark = this.hooks.traffic.mark()
  }

  private async frameOf({ frameKey }: Element): Promise<FrameInfo> {
    const found = (await this.cdp.frames()).find(({ key }) => key === frameKey)
    if (!found) throw new NotSentError(MOVED)
    return found
  }

  /** 다른 프로세스의 iframe이면 바깥 화면도 그 iframe이 보이게 옮긴다. */
  private async scrollTo(backendNodeId: number, frame: FrameInfo): Promise<void> {
    await this.cdp
      .send('DOM.scrollIntoViewIfNeeded', { backendNodeId }, frame.sessionId)
      .catch(() => undefined)
    if (frame.sessionId === undefined) return
    const frames = await this.cdp.frames()
    const byKey = (key: string | null): FrameInfo | undefined => frames.find((each) => each.key === key)
    let top = frame
    for (let up = byKey(top.parentKey); up?.sessionId === frame.sessionId; up = byKey(top.parentKey)) {
      top = up
    }
    const outer = byKey(top.parentKey)
    if (!outer) return
    const owner = await this.cdp.send<{ backendNodeId: number }>(
      'DOM.getFrameOwner',
      { frameId: top.frameId },
      outer.sessionId
    )
    await this.scrollTo(owner.backendNodeId, outer)
  }

  /** 그 자리의 요소. 다른 프로세스의 iframe이면 안으로 들어가며 찾는다. */
  private async hitAt(point: Point): Promise<Hit | null> {
    const frames = await this.cdp.frames()
    let root = frames[0]
    let at = point
    for (;;) {
      const { sessionId } = root
      const scroll = await this.scrollOf(root)
      const found = await this.cdp
        .send<{ backendNodeId: number; frameId: string }>(
          'DOM.getNodeForLocation',
          { x: Math.round(at.x + scroll.x), y: Math.round(at.y + scroll.y) },
          sessionId
        )
        .catch(() => null)
      if (!found) return null
      const node = await this.describe({ backendNodeId: found.backendNodeId }, sessionId)
      const inner = this.frameIn(node, frames)
      if (!inner) {
        const frame = frames.find(({ frameId }) => frameId === found.frameId)
        if (!frame) throw new Error('입력을 받을 화면을 찾지 못했습니다.')
        const { backendNodeId } = found
        if (!node.pseudoType) return { frame, nodeId: backendNodeId }
        return { frame, nodeId: await ownerOfPseudo(this.cdp, backendNodeId, sessionId) }
      }
      // 같은 프로세스의 iframe에서 여백처럼 안쪽 요소가 없는 자리다.
      if (inner.sessionId === sessionId) return { frame: inner, nodeId: found.backendNodeId }
      const corner = await this.cdp.cornerOf(found.backendNodeId, sessionId)
      at = { x: at.x - corner.x, y: at.y - corner.y }
      root = inner
    }
  }

  private async scrollOf(frame: FrameInfo): Promise<Point> {
    const contextId = await this.world(frame)
    const { result } = await this.cdp.send<{ result: { value: Point } }>(
      'Runtime.evaluate',
      { expression: '({ x: scrollX, y: scrollY })', contextId, returnByValue: true },
      frame.sessionId
    )
    return result.value
  }

  private async describe(params: object, sessionId?: string): Promise<DomNode> {
    return (await this.cdp.send<{ node: DomNode }>('DOM.describeNode', params, sessionId)).node
  }

  /** 화면을 담은 요소(iframe, object 등)이면 안의 frame. */
  private frameIn({ nodeName, frameId }: DomNode, frames: readonly FrameInfo[]): FrameInfo | null {
    if (frameId === undefined || nodeName === 'HTML' || nodeName === '#document') return null
    const frame = frames.find((each) => each.frameId === frameId)
    if (!frame) throw new Error('입력을 받을 화면을 찾지 못했습니다.')
    return frame
  }

  private async world({ frameId, sessionId }: FrameInfo): Promise<number> {
    const { executionContextId } = await this.cdp.send<{ executionContextId: number }>(
      'Page.createIsolatedWorld',
      { frameId, worldName: WORLD },
      sessionId
    )
    return executionContextId
  }

  private async evaluate(frame: FrameInfo, expression: string): Promise<string | null> {
    const contextId = await this.world(frame)
    const { result } = await this.cdp.send<{ result: Remote }>(
      'Runtime.evaluate',
      { expression, contextId },
      frame.sessionId
    )
    return result.objectId ?? null
  }

  private async resolve(backendNodeId: number, frame: FrameInfo): Promise<string | undefined> {
    const executionContextId = await this.world(frame)
    const { object } = await this.cdp
      .send<{ object: Remote }>(
        'DOM.resolveNode',
        { backendNodeId, executionContextId },
        frame.sessionId
      )
      .catch(() => Promise.reject(new NotSentError(MOVED)))
    return object.objectId
  }

  private async callOn(
    { nodeId }: Element,
    frame: FrameInfo,
    functionDeclaration: string,
    args: readonly object[] = []
  ): Promise<unknown> {
    const objectId = await this.resolve(nodeId, frame)
    const { result, exceptionDetails } = await this.cdp.send<{
      result: Remote
      exceptionDetails?: unknown
    }>(
      'Runtime.callFunctionOn',
      { objectId, functionDeclaration, arguments: args, returnByValue: true },
      frame.sessionId
    )
    if (exceptionDetails) throw new Error('요소를 다루지 못했습니다. 다시 읽으세요.')
    return result.value
  }
}

export function createPageInput(cdp: Cdp, hooks: PageInputHooks): PageInput {
  return new CdpInput(cdp, hooks)
}
