import type { Cdp, FrameInfo } from './cdp'
import type { AXNode, FrameNodes } from './page-reader'
import { stricter, type Access } from './policy'
import { clickablesOf, headersOf, type Snapshot } from './snapshot'

export type AccessReader = (frame: FrameInfo) => Access

const ATTEMPTS = 3

/** frame과 그것을 담은 화면들 중 가장 엄격한 규칙. */
export function accessIn(
  frames: readonly FrameInfo[],
  frame: FrameInfo,
  accessOf: AccessReader
): Access {
  const outer = frames.find(({ key }) => key === frame.parentKey)
  return outer ? stricter(accessOf(frame), accessIn(frames, outer, accessOf)) : accessOf(frame)
}

const isSame = (a: FrameInfo, b: FrameInfo): boolean => a.key === b.key && a.url === b.url

/** 읽지 못하면 null이다. */
async function axOf(
  cdp: Cdp,
  { frameId, sessionId }: FrameInfo
): Promise<readonly AXNode[] | null> {
  const tree = cdp.send<{ nodes: readonly AXNode[] }>(
    'Accessibility.getFullAXTree',
    { frameId },
    sessionId
  )
  return tree.then(({ nodes }) => nodes).catch(() => null)
}

type Marks = Pick<FrameNodes, 'clickable' | 'headers'>

/** frameId마다, 누를 수 있는 노드와 머리글 행. */
async function marksFor(
  cdp: Cdp,
  frames: readonly FrameInfo[]
): Promise<ReadonlyMap<string, Marks>> {
  const sessions = [...new Set(frames.map(({ sessionId }) => sessionId))]
  const found = await Promise.all(
    sessions.map((sessionId) =>
      cdp
        .send<Snapshot>('DOMSnapshot.captureSnapshot', { computedStyles: ['cursor'] }, sessionId)
        .then((snapshot) => {
          const headers = headersOf(snapshot)
          return [...clickablesOf(snapshot)].map(
            ([id, clickable]) => [id, { clickable, headers: headers.get(id) }] as const
          )
        })
        .catch(() => [])
    )
  )
  return new Map(found.flat())
}

async function readOnce(
  cdp: Cdp,
  frames: readonly FrameInfo[],
  accessOf: AccessReader
): Promise<readonly FrameNodes[]> {
  const open = frames.filter((frame) => accessIn(frames, frame, accessOf) !== 'none')
  const [marks, trees] = await Promise.all([
    marksFor(cdp, open),
    Promise.all(open.map(async (frame) => [frame.key, await axOf(cdp, frame)] as const))
  ])
  const nodes = new Map(trees)
  return frames.map((frame) => ({
    key: frame.key,
    // 읽지 못한 화면을 빈 화면으로 알리면, 없는 것을 확인하는 조건이 거짓으로 맞는다.
    access: nodes.get(frame.key) === null ? 'none' : accessIn(frames, frame, accessOf),
    ax: nodes.get(frame.key) ?? [],
    ...((nodes.has(frame.key) && marks.get(frame.frameId)) || { clickable: new Map() }),
    isUnread: nodes.get(frame.key) === null
  }))
}

/**
 * 모든 frame의 내용을 읽는다. 앞에서 본 주소로 다른 화면을 읽지 않도록, 읽은 뒤에 주소가 그대로인지 본다.
 * 계속 바뀌는 frame은 막는다.
 */
export async function readFrames(
  cdp: Cdp,
  accessOf: AccessReader
): Promise<readonly FrameNodes[]> {
  let before = await cdp.frames()
  for (let attempt = 1; ; attempt += 1) {
    const read = await readOnce(cdp, before, accessOf)
    const after = await cdp.frames()
    const kept = (at: number): boolean => after.some((frame) => isSame(frame, before[at]))
    if (before.length === after.length && read.every((_frame, at) => kept(at))) return read
    if (attempt === ATTEMPTS) {
      return read.map((frame, at) =>
        kept(at) ? frame : { ...frame, access: 'none', ax: [], clickable: new Map(), isUnread: true }
      )
    }
    before = after
  }
}
