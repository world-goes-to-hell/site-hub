import type { WebContents } from 'electron'
import type { Point } from '../../shared/agent-tools'
import { parseWebUrl } from '../../shared/url-match'

export const COMMAND_TIMEOUT_MS = 8000

export interface FrameInfo {
  /** 문서마다 다르다. 새 문서를 열면 바뀌므로, 앞 문서의 ref가 다른 요소를 가리키지 않는다. */
  readonly key: string
  readonly frameId: string
  /** 다른 프로세스에서 도는 iframe이면 그 연결. */
  readonly sessionId?: string
  readonly url: string
  /** 주소가 없는 화면을 만든 화면의 주소. */
  readonly creatorUrl: string | null
  /** 이 frame을 담은 frame. 최상위면 null이다. */
  readonly parentKey: string | null
}

/** 페이지가 띄운 확인 창. */
export interface PageDialog {
  /** alert, confirm, prompt, beforeunload. */
  readonly type: string
  readonly message: string
  /** 창을 띄운 frame의 주소. */
  readonly url: string
  /** true면 확인을 누른다. */
  answer(accept: boolean): void
}

export interface CdpHooks {
  onDialog(dialog: PageDialog): void
  /** 누가 답했든 확인 창이 닫혔다. */
  onDialogClosed(): void
  /** 그 밖의 이벤트. */
  onEvent(method: string, params: Readonly<Record<string, unknown>>, sessionId?: string): void
  /** 화면이 끝났거나 개발자 도구가 연결을 가져갔다. 한 번만 부른다. */
  onGone(reason: string): void
}

export interface Cdp {
  attach(): Promise<void>
  send<T = Record<string, unknown>>(method: string, params?: object, sessionId?: string): Promise<T>
  /** 최상위부터, 담은 frame이 담긴 frame보다 먼저 나온다. */
  frames(): Promise<readonly FrameInfo[]>
  /** 마지막으로 읽은 목록. 확인 창이 떠 있어 새로 읽을 수 없을 때 쓴다. */
  lastFrames(): readonly FrameInfo[]
  /** iframe 요소의 안쪽 왼쪽 위 자리. 크기를 바꾸거나 돌려 그렸으면 실패한다. */
  cornerOf(backendNodeId: number, sessionId?: string): Promise<Point>
  /** 그 frame의 좌표에 더하면 창의 좌표가 된다. */
  offsetOf(frame: Pick<FrameInfo, 'sessionId'>): Promise<Point>
  dispose(): void
}

interface FrameTree {
  readonly frame: { readonly id: string; readonly url: string; readonly loaderId: string }
  readonly childFrames?: readonly FrameTree[]
}

/** 다른 프로세스의 iframe 하나. */
interface Child {
  readonly targetId: string
  readonly parentSession?: string
  readonly parentFrameId?: string
  readonly ready: Promise<void>
}

type Params = Readonly<Record<string, unknown>>

const GONE = '화면과의 연결이 끊어졌습니다.'

class ContentsCdp implements Cdp {
  private children: ReadonlyMap<string, Child> = new Map()
  private keys: ReadonlyMap<string, string> = new Map()
  private made = 0
  private last: readonly FrameInfo[] = []
  private isGone = false
  /** 연결이 끊기면 실패한다. */
  private readonly gone: Promise<never>
  private failAll: (error: Error) => void = () => undefined

  constructor(
    private readonly contents: WebContents,
    private readonly hooks: CdpHooks
  ) {
    this.gone = new Promise((_resolve, reject) => {
      this.failAll = reject
    })
    this.gone.catch(() => undefined)
  }

  async attach(): Promise<void> {
    const { debugger: debug } = this.contents
    debug.attach('1.3')
    debug.on('message', (_event, method, params, sessionId) =>
      this.onMessage(method, params as Params, sessionId || undefined)
    )
    debug.on('detach', () => this.end(true))
    this.contents.on('render-process-gone', () => this.end(true))
    await this.enable()
    // 가려진 창에서도 입력과 화면 갱신이 멈추지 않게 한다.
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  }

  async send<T>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    if (this.isGone) throw new Error(GONE)
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`화면이 응답하지 않습니다. (${method})`)),
        COMMAND_TIMEOUT_MS
      )
    })
    const answer = this.contents.debugger.sendCommand(method, params, sessionId)
    try {
      return (await Promise.race([answer, late, this.gone])) as T
    } finally {
      clearTimeout(timer)
    }
  }

  async frames(): Promise<readonly FrameInfo[]> {
    await Promise.all([...this.children.values()].map(({ ready }) => ready))
    const sessions = [undefined, ...this.children.keys()]
    const trees = await Promise.all(sessions.map((sessionId) => this.treeOf(sessionId)))
    const found = trees.flatMap((tree) => (tree ? [tree] : []))
    this.assignKeys(found)
    this.last = found.reduce<readonly FrameInfo[]>((done, { tree, sessionId }) => {
      const isTop = sessionId === undefined
      // 바깥 화면을 알 수 없으면 최상위 화면에 담긴 것으로 본다.
      const outer = isTop ? null : (this.ownerOf(sessionId, done) ?? done[0] ?? null)
      return [...done, ...this.flatten(tree, sessionId, outer)]
    }, [])
    return this.last
  }

  lastFrames(): readonly FrameInfo[] {
    return this.last
  }

  async cornerOf(backendNodeId: number, sessionId?: string): Promise<Point> {
    const { model } = await this.send<{
      model: {
        content: readonly number[]
        border: readonly number[]
        width: number
        height: number
      }
    }>('DOM.getBoxModel', { backendNodeId }, sessionId)
    const [left, top, right, rightTop, , bottom] = model.border
    const isScaled =
      Math.abs(right - left - model.width) > 1.5 || Math.abs(bottom - top - model.height) > 1.5
    if (isScaled || Math.abs(rightTop - top) > 0.5) {
      throw new Error('크기를 바꾸거나 기울여 그린 iframe 안의 자리는 알 수 없습니다.')
    }
    return { x: model.content[0], y: model.content[1] }
  }

  async offsetOf({ sessionId }: Pick<FrameInfo, 'sessionId'>): Promise<Point> {
    const child = sessionId === undefined ? undefined : this.children.get(sessionId)
    if (!child) return { x: 0, y: 0 }
    const { targetId: frameId, parentSession } = child
    const { backendNodeId } = await this.send<{ backendNodeId: number }>(
      'DOM.getFrameOwner',
      { frameId },
      parentSession
    )
    const corner = await this.cornerOf(backendNodeId, parentSession)
    const outer = await this.offsetOf({ sessionId: parentSession })
    return { x: outer.x + corner.x, y: outer.y + corner.y }
  }

  dispose(): void {
    this.end(false)
    if (this.contents.isDestroyed()) return
    const { debugger: debug } = this.contents
    if (debug.isAttached()) debug.detach()
  }

  private end(tell: boolean): void {
    if (this.isGone) return
    this.isGone = true
    this.failAll(new Error(GONE))
    if (tell) this.hooks.onGone(GONE)
  }

  private async enable(sessionId?: string): Promise<void> {
    const autoAttach = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }
    await Promise.all([
      this.send('Page.enable', {}, sessionId),
      this.send('DOM.enable', {}, sessionId),
      this.send('Accessibility.enable', {}, sessionId),
      this.send('Network.enable', {}, sessionId),
      this.send('Runtime.enable', {}, sessionId),
      // 파일 선택 창이 뜨면 사용자가 쓰던 창의 포커스를 가져간다.
      this.send('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId).catch(
        () => undefined
      ),
      this.send('Target.setAutoAttach', autoAttach, sessionId)
    ])
  }

  private onMessage(method: string, params: Params, sessionId?: string): void {
    if (method === 'Target.attachedToTarget') this.addChild(params, sessionId)
    else if (method === 'Target.detachedFromTarget') {
      this.children = new Map([...this.children].filter(([id]) => id !== params['sessionId']))
    } else if (method === 'Page.javascriptDialogOpening') {
      this.hooks.onDialog({
        type: String(params['type']),
        message: String(params['message']),
        url: String(params['url'] ?? ''),
        // 화면이나 창이 먼저 닫히면 답할 곳이 없다.
        answer: (accept) =>
          void this.send('Page.handleJavaScriptDialog', { accept }, sessionId).catch(() => undefined)
      })
    } else if (method === 'Page.javascriptDialogClosed') this.hooks.onDialogClosed()
    else this.hooks.onEvent(method, params, sessionId)
  }

  /** 연결되기 전에 열린 화면은 이동했다는 이벤트가 오지 않으므로 대신 알린다. */
  private async introduce(sessionId: string, parentId?: string): Promise<void> {
    await this.send('Page.enable', {}, sessionId)
    const found = await this.treeOf(sessionId)
    const tell = ({ frame, childFrames = [] }: FrameTree, outer?: string): void => {
      const params = { frame: { ...frame, parentId: outer } }
      this.hooks.onEvent('Page.frameNavigated', params, sessionId)
      childFrames.forEach((child) => tell(child, frame.id))
    }
    if (found) tell(found.tree, parentId)
  }

  private addChild(params: Params, parentSession?: string): void {
    const info = params['targetInfo'] as {
      type: string
      targetId: string
      parentFrameId?: string
    }
    const sessionId = String(params['sessionId'])
    if (info.type !== 'iframe') return
    // 준비하는 사이에 사라질 수 있다. 그런 frame은 목록에서 빠진다.
    const { targetId, parentFrameId } = info
    const ready = this.introduce(sessionId, parentFrameId)
      .then(() => this.enable(sessionId))
      .catch(() => undefined)
    const child: Child = { targetId, parentSession, parentFrameId, ready }
    this.children = new Map([...this.children, [sessionId, child]])
  }

  /** 최상위 화면을 읽지 못하면 실패하고, 그사이 사라진 iframe은 뺀다. */
  private async treeOf(
    sessionId: string | undefined
  ): Promise<{ tree: FrameTree; sessionId?: string } | null> {
    try {
      const { frameTree } = await this.send<{ frameTree: FrameTree }>('Page.getFrameTree', {}, sessionId)
      return { tree: frameTree, sessionId }
    } catch (error) {
      if (sessionId === undefined) throw error
      return null
    }
  }

  private documentId(frame: FrameTree['frame'], sessionId?: string): string {
    return JSON.stringify([sessionId ?? '', frame.id, frame.loaderId])
  }

  private assignKeys(trees: readonly { tree: FrameTree; sessionId?: string }[]): void {
    const idsIn = (tree: FrameTree, sessionId?: string): string[] => [
      this.documentId(tree.frame, sessionId),
      ...(tree.childFrames ?? []).flatMap((child) => idsIn(child, sessionId))
    ]
    const ids = trees.flatMap(({ tree, sessionId }) => idsIn(tree, sessionId))
    this.keys = new Map(ids.map((id) => [id, this.keys.get(id) ?? `f${this.made++}`]))
  }

  private flatten(tree: FrameTree, sessionId: string | undefined, outer: FrameInfo | null): FrameInfo[] {
    const { id: frameId, url } = tree.frame
    const info: FrameInfo = {
      key: this.keys.get(this.documentId(tree.frame, sessionId)) ?? '',
      frameId,
      ...(sessionId === undefined ? {} : { sessionId }),
      url,
      creatorUrl: outer && (parseWebUrl(outer.url) ? outer.url : outer.creatorUrl),
      parentKey: outer?.key ?? null
    }
    return [info, ...(tree.childFrames ?? []).flatMap((child) => this.flatten(child, sessionId, info))]
  }

  /** 다른 프로세스의 iframe을 담은 frame. 어느 것인지 모르면 그 연결의 최상위 frame이다. */
  private ownerOf(sessionId: string, done: readonly FrameInfo[]): FrameInfo | null {
    const child = this.children.get(sessionId)
    return (
      done.find(({ frameId }) => frameId === child?.parentFrameId) ??
      done.find((frame) => frame.sessionId === child?.parentSession) ??
      null
    )
  }
}

export function createCdp(contents: WebContents, hooks: CdpHooks): Cdp {
  return new ContentsCdp(contents, hooks)
}
