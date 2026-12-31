import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMMAND_TIMEOUT_MS, createCdp, type PageDialog } from './cdp'

type Answer = (params: Record<string, unknown>, sessionId?: string) => unknown

const doc = (id: string, url: string, childFrames: object[] = [], loaderId = `${id}-1`) => ({
  frame: { id, url, loaderId },
  childFrames
})

function setup(answers: Record<string, Answer> = {}) {
  const sent: { method: string; params: Record<string, unknown>; sessionId?: string }[] = []
  const debug = Object.assign(new EventEmitter(), {
    attach: vi.fn(),
    detach: vi.fn(),
    isAttached: () => true,
    sendCommand: (method: string, params: Record<string, unknown> = {}, sessionId?: string) => {
      sent.push({ method, params, sessionId })
      return Promise.resolve(answers[method]?.(params, sessionId) ?? {})
    }
  })
  const contents = Object.assign(new EventEmitter(), { debugger: debug, isDestroyed: () => false })
  const hooks = {
    onDialog: vi.fn((_dialog: PageDialog) => undefined),
    onDialogClosed: vi.fn(),
    onEvent: vi.fn(),
    onGone: vi.fn()
  }
  const cdp = createCdp(contents as unknown as WebContents, hooks)
  const message = (method: string, params: object, sessionId = ''): void => {
    debug.emit('message', {}, method, params, sessionId)
  }
  const attachFrame = (sessionId: string, targetId: string, parentSession = ''): void =>
    message(
      'Target.attachedToTarget',
      { sessionId, targetInfo: { type: 'iframe', targetId } },
      parentSession
    )
  return { cdp, contents, debug, hooks, sent, message, attachFrame }
}

describe('createCdp', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('답이 없는 명령은 정한 시간 뒤에 실패한다', async () => {
    const { cdp } = setup({ 'Page.reload': () => new Promise(() => undefined) })
    const failed = expect(cdp.send('Page.reload')).rejects.toThrow('응답하지 않습니다')
    await vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS)
    await failed
  })

  it('다른 프로세스의 iframe이 붙고 떨어지는 것을 따라간다', async () => {
    const { cdp, attachFrame, message, sent } = setup({
      'Page.getFrameTree': (_params, sessionId) => ({
        frameTree: sessionId
          ? doc('B', 'https://b.co.kr/', [doc('C', 'about:blank')])
          : doc('A', 'https://a.co.kr/')
      })
    })
    await cdp.attach()
    attachFrame('s1', 'B')
    const frames = await cdp.frames()
    expect(frames.map(({ frameId, sessionId, url }) => [frameId, sessionId, url])).toEqual([
      ['A', undefined, 'https://a.co.kr/'],
      ['B', 's1', 'https://b.co.kr/'],
      ['C', 's1', 'about:blank']
    ])
    expect(frames[1].parentKey).toBe(frames[0].key)
    expect(frames[2].creatorUrl).toBe('https://b.co.kr/')
    expect(sent.some(({ method, sessionId }) => method === 'Page.enable' && sessionId === 's1')).toBe(true)

    message('Target.detachedFromTarget', { sessionId: 's1' })
    expect((await cdp.frames()).map(({ frameId }) => frameId)).toEqual(['A'])
  })

  it('안쪽 iframe에 담긴 iframe은 그 안쪽 frame에 이어진다', async () => {
    const { cdp, message } = setup({
      'Page.getFrameTree': (_params, sessionId) => ({
        frameTree: sessionId ? doc('B', 'x:') : doc('A', 'x:', [doc('inner', 'x:')])
      })
    })
    await cdp.attach()
    const targetInfo = { type: 'iframe', targetId: 'B', parentFrameId: 'inner' }
    message('Target.attachedToTarget', { sessionId: 's1', targetInfo })
    const [, inner, b] = await cdp.frames()
    expect(b.parentKey).toBe(inner.key)
  })

  it('새 문서를 열면 key가 바뀌고, 그대로면 유지된다', async () => {
    let loader = 'one'
    const { cdp } = setup({
      'Page.getFrameTree': () => ({ frameTree: doc('A', 'https://a.co.kr/', [], loader) })
    })
    await cdp.attach()
    const [first] = await cdp.frames()
    const [same] = await cdp.frames()
    loader = 'two'
    const [next] = await cdp.frames()
    expect(same.key).toBe(first.key)
    expect(next.key).not.toBe(first.key)
  })

  it.each(['detach', 'gone'])('연결이 끊기면(%s) 한 번만 알리고 기다리던 명령을 모두 실패시킨다', async (how) => {
    const never = (): Promise<never> => new Promise(() => undefined)
    const { cdp, contents, debug, hooks } = setup({ 'Page.reload': never })
    await cdp.attach()
    const waiting = [cdp.send('Page.reload'), cdp.send('Page.reload')]
    const failed = Promise.all(waiting.map((each) => expect(each).rejects.toThrow('끊어졌습니다')))
    if (how === 'detach') debug.emit('detach', {}, 'target closed')
    contents.emit('render-process-gone', {}, { reason: 'crashed' })
    debug.emit('detach', {}, 'target closed')
    await failed
    expect(hooks.onGone).toHaveBeenCalledTimes(1)
    await expect(cdp.send('Page.enable')).rejects.toThrow('끊어졌습니다')
  })

  it('스스로 끊을 때는 알리지 않는다', async () => {
    const { cdp, debug, hooks } = setup()
    await cdp.attach()
    cdp.dispose()
    debug.emit('detach', {}, 'target closed')
    expect(debug.detach).toHaveBeenCalled()
    expect(hooks.onGone).not.toHaveBeenCalled()
  })

  it('확인 창을 알리고, 답하면 그 화면에 보낸다', async () => {
    const { cdp, hooks, message, sent } = setup()
    await cdp.attach()
    message('Page.javascriptDialogOpening', { type: 'confirm', message: '지울까요?', url: 'https://a.co.kr/' }, 's1')
    const [dialog] = hooks.onDialog.mock.calls[0]
    expect(dialog).toMatchObject({
      type: 'confirm',
      message: '지울까요?',
      url: 'https://a.co.kr/'
    })
    expect(sent.at(-1)?.method).not.toBe('Page.handleJavaScriptDialog')
    dialog.answer(false)
    expect(sent.at(-1)).toEqual({
      method: 'Page.handleJavaScriptDialog',
      params: { accept: false },
      sessionId: 's1'
    })
    message('Page.javascriptDialogClosed', { result: true }, 's1')
    expect(hooks.onDialogClosed).toHaveBeenCalledTimes(1)
  })

  it('다른 프로세스의 iframe은 바깥 화면에서의 자리를 더한다', async () => {
    const { cdp, attachFrame } = setup({
      'Page.getFrameTree': (_params, sessionId) => ({
        frameTree: { undefined: doc('A', 'x:'), s1: doc('B', 'x:'), s2: doc('C', 'x:') }[
          String(sessionId)
        ]
      }),
      'DOM.getFrameOwner': ({ frameId }) => ({ backendNodeId: frameId === 'B' ? 1 : 2 }),
      'DOM.getBoxModel': ({ backendNodeId }) => ({
        model: { content: backendNodeId === 1 ? [10, 20] : [3, 4], border: [0, 0, 50, 0, 50, 40], width: 50, height: 40 }
      })
    })
    await cdp.attach()
    attachFrame('s1', 'B')
    attachFrame('s2', 'C', 's1')
    const [a, b, c] = await cdp.frames()
    expect(await cdp.offsetOf(a)).toEqual({ x: 0, y: 0 })
    expect(await cdp.offsetOf(b)).toEqual({ x: 10, y: 20 })
    expect(await cdp.offsetOf(c)).toEqual({ x: 13, y: 24 })
  })

  it('크기를 바꿔 그린 iframe의 자리는 알 수 없다고 한다', async () => {
    const { cdp } = setup({
      'DOM.getBoxModel': () => ({ model: { content: [0, 0], border: [0, 0, 50, 0, 50, 20], width: 50, height: 40 } })
    })
    await cdp.attach()
    await expect(cdp.cornerOf(1)).rejects.toThrow('크기를 바꾸거나')
  })
})
