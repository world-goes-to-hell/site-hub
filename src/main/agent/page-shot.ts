import { nativeImage, type NativeImage } from 'electron'
import type { Point } from '../../shared/agent-tools'
import type { Cdp, FrameInfo } from './cdp'
import { documentOf, nodesIn } from './dom-tree'
import { isProtected, maskSecrets, type AXNode, type FrameNodes } from './page-reader'

export interface Size {
  readonly width: number
  readonly height: number
}
export type Rect = Point & Size

const JPEG_QUALITY = 75
/** 캡처에서 가린 자리의 색(BGRA). */
const COVER = Buffer.from([0x33, 0x33, 0x33, 0xff])

/** 네 꼭짓점 [x, y, …]을 감싸는 네모. */
export function boundsOf(quad: readonly number[], offset: Point): Rect {
  const xs = quad.filter((_value, at) => at % 2 === 0)
  const ys = quad.filter((_value, at) => at % 2 === 1)
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  return {
    x: x + offset.x,
    y: y + offset.y,
    width: Math.max(...xs) - x,
    height: Math.max(...ys) - y
  }
}

const clamp = (value: number, max: number): number => Math.min(Math.max(value, 0), max)

/** 한 화소가 4바이트인 그림의 영역을 칠한 새 그림. */
export function paintOver(bitmap: Buffer, { width, height }: Size, rects: readonly Rect[]): Buffer {
  const painted = Buffer.from(bitmap)
  for (const rect of rects) {
    const left = clamp(Math.floor(rect.x), width)
    const right = clamp(Math.ceil(rect.x + rect.width), width)
    const top = clamp(Math.floor(rect.y), height)
    const bottom = clamp(Math.ceil(rect.y + rect.height), height)
    for (let y = top; y < bottom && left < right; y += 1) {
      painted.fill(COVER, (y * width + left) * 4, (y * width + right) * 4)
    }
  }
  return painted
}

const holds = (node: AXNode, secrets: readonly string[]): boolean =>
  [node.name?.value, node.value?.value]
    .map((text) => String(text ?? ''))
    .some((text) => maskSecrets(text, secrets) !== text)

/** 보이지 않는 노드에는 자리가 없다. */
export async function rectOf(
  cdp: Cdp,
  backendNodeId: number,
  sessionId: string | undefined,
  offset: Point
): Promise<readonly Rect[]> {
  const box = cdp
    .send<{ model: { border: readonly number[] } }>('DOM.getBoxModel', { backendNodeId }, sessionId)
    .then(({ model }) => [model.border])
  const quads = await box.catch(() =>
    cdp
      .send<{ quads: readonly (readonly number[])[] }>(
        'DOM.getContentQuads',
        { backendNodeId },
        sessionId
      )
      .then((found) => found.quads)
      .catch(() => [])
  )
  return quads.map((quad) => boundsOf(quad, offset))
}

/** 스크롤되는 영역의 끝에 걸치면 잘려 보이므로 가운데로 옮긴다. 글자나 가상 요소는 담은 요소를 옮긴다. */
const TO_CENTER = `function () {
  const element = this.scrollIntoView ? this : this.parentElement
  element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
}`

/** 요소를 화면 가운데로 옮기고 그 자리를 돌려준다. 보이지 않으면 null이다. */
export async function centeredRect(
  cdp: Cdp,
  backendNodeId: number,
  frame: FrameInfo
): Promise<Rect | null> {
  const { sessionId } = frame
  await cdp
    .send<{ object: { objectId?: string } }>('DOM.resolveNode', { backendNodeId }, sessionId)
    .then(({ object: { objectId } }) =>
      cdp.send(
        'Runtime.callFunctionOn',
        { objectId, functionDeclaration: TO_CENTER, silent: true },
        sessionId
      )
    )
    .catch(() => undefined)
  const [rect] = await rectOf(cdp, backendNodeId, sessionId, await cdp.offsetOf(frame))
  return rect ?? null
}

/** 다른 화면에 담긴 막힌 frame의 자리. */
async function blockedRect(
  cdp: Cdp,
  frame: FrameInfo,
  frames: readonly FrameInfo[]
): Promise<readonly Rect[]> {
  const outer = frames.find(({ key }) => key === frame.parentKey)
  if (!outer) return []
  const { backendNodeId } = await cdp.send<{ backendNodeId: number }>(
    'DOM.getFrameOwner',
    { frameId: frame.frameId },
    outer.sessionId
  )
  return rectOf(cdp, backendNodeId, outer.sessionId, await cdp.offsetOf(outer))
}

const OWNERS: ReadonlySet<string> = new Set(['IFRAME', 'FRAME', 'OBJECT', 'EMBED'])

/** 응답이 없어 목록에 없는 iframe의 자리. 무엇인지 알 수 없으므로 가린다. */
async function unknownRects(
  cdp: Cdp,
  frames: readonly FrameInfo[]
): Promise<readonly Rect[]> {
  const known = new Set(frames.map(({ frameId }) => frameId))
  const sessions = [...new Set(frames.map(({ sessionId }) => sessionId))]
  const found = sessions.map(async (sessionId) => {
    const root = await documentOf(cdp, sessionId)
    const strangers = nodesIn(root).filter(
      ({ nodeName, frameId }) =>
        OWNERS.has(nodeName) && frameId !== undefined && !known.has(frameId)
    )
    if (strangers.length === 0) return []
    const offset = await cdp.offsetOf({ sessionId })
    const rects = strangers.map((node) => rectOf(cdp, node.backendNodeId, sessionId, offset))
    return (await Promise.all(rects)).flat()
  })
  return (await Promise.all(found)).flat()
}

/** 캡처에서 가릴 자리. 비밀번호 칸, 자동 입력한 비밀번호가 보이는 곳, 막힌 frame이다. */
export async function coveredRects(
  cdp: Cdp,
  nodes: readonly FrameNodes[],
  secrets: readonly string[]
): Promise<readonly Rect[]> {
  const frames = await cdp.frames()
  const found = await Promise.all(
    nodes.map(async ({ key, access, ax }): Promise<readonly Rect[]> => {
      const frame = frames.find((each) => each.key === key)
      if (!frame) throw new Error('화면이 바뀌는 중이라 캡처하지 못했습니다. 다시 시도하세요.')
      if (access === 'none') return blockedRect(cdp, frame, frames)
      const hidden = ax.filter(
        (node) =>
          node.backendDOMNodeId !== undefined &&
          node.role?.value !== 'RootWebArea' &&
          (isProtected(node) || holds(node, secrets))
      )
      if (hidden.length === 0) return []
      const offset = await cdp.offsetOf(frame)
      const rects = hidden.map((node) =>
        rectOf(cdp, Number(node.backendDOMNodeId), frame.sessionId, offset)
      )
      return (await Promise.all(rects)).flat()
    })
  )
  return [...found.flat(), ...(await unknownRects(cdp, frames))]
}

/** 글꼴을 받는 동안에는 글자가 보이지 않는다. */
const FONTS_READY = `Promise.race([
  document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => done()))),
  new Promise((done) => setTimeout(done, 3000))
]).then(() => 0)`

export async function captureImage(cdp: Cdp): Promise<NativeImage> {
  await cdp
    .send('Runtime.evaluate', { expression: FONTS_READY, awaitPromise: true })
    .catch(() => undefined)
  const { data } = await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' })
  return nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
}

/**
 * 영역을 칠하고, 화면의 CSS 화소와 같은 크기의 JPEG(base64)로 만든다. 그래야 캡처에서 본 자리를 그대로 누를 수 있다.
 * crop을 주면 그 영역만 남긴다. 좌표는 모두 CSS 화소다.
 */
export function finishShot(
  image: NativeImage,
  view: Size,
  covered: readonly Rect[],
  crop?: Rect
): string {
  const size = image.getSize()
  const scale = size.width / view.width
  const scaled = covered.map(({ x, y, width, height }) => ({
    x: x * scale,
    y: y * scale,
    width: width * scale,
    height: height * scale
  }))
  const painted = nativeImage
    .createFromBitmap(paintOver(image.toBitmap(), size, scaled), size)
    .resize({ width: view.width, quality: 'best' })
  if (!crop) return painted.toJPEG(JPEG_QUALITY).toString('base64')
  const x = clamp(Math.floor(crop.x), view.width - 1)
  const y = clamp(Math.floor(crop.y), view.height - 1)
  const width = Math.max(1, clamp(Math.ceil(crop.x + crop.width), view.width) - x)
  const height = Math.max(1, clamp(Math.ceil(crop.y + crop.height), view.height) - y)
  return painted.crop({ x, y, width, height }).toJPEG(JPEG_QUALITY).toString('base64')
}
