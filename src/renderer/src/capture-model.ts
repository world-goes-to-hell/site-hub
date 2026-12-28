/** 캡처한 그림 위의 표시. 좌표는 그림의 픽셀이다. */
export type CaptureTool = 'box' | 'arrow' | 'pen' | 'cover'

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Mark {
  readonly tool: CaptureTool
  readonly points: readonly Point[]
}

export const startMark = (tool: CaptureTool, at: Point): Mark => ({ tool, points: [at, at] })

/** 펜은 지나간 자리를 모두 남기고, 나머지는 시작과 끝만 둔다. */
export function extendMark({ tool, points }: Mark, to: Point): Mark {
  return { tool, points: tool === 'pen' ? [...points, to] : [points[0], to] }
}

/** 누르기만 하고 끌지 않은 표시는 남기지 않는다. */
export function isTiny({ points }: Mark, least: number): boolean {
  return points.every(({ x, y }) => Math.hypot(x - points[0].x, y - points[0].y) < least)
}

/** 화살촉의 두 끝. */
export function arrowHead(from: Point, to: Point, size: number): readonly [Point, Point] {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const wing = (turn: number): Point => ({
    x: to.x - size * Math.cos(angle + turn),
    y: to.y - size * Math.sin(angle + turn)
  })
  return [wing(Math.PI / 6), wing(-Math.PI / 6)]
}

const MARK_COLOR = '#e02d22'
const COVER_COLOR = '#5c6675'

function line(context: CanvasRenderingContext2D, points: readonly Point[]): void {
  context.beginPath()
  points.forEach(({ x, y }, index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)))
  context.stroke()
}

/** unit은 화면의 1px에 해당하는 그림의 픽셀이다. */
export function drawMark(context: CanvasRenderingContext2D, mark: Mark, unit: number): void {
  const { tool, points } = mark
  const [from, to] = [points[0], points[points.length - 1]]
  const box = [from.x, from.y, to.x - from.x, to.y - from.y] as const
  context.strokeStyle = MARK_COLOR
  context.fillStyle = COVER_COLOR
  context.lineWidth = 3 * unit
  context.lineCap = 'round'
  context.lineJoin = 'round'
  if (tool === 'cover') return context.fillRect(...box)
  if (tool === 'box') return context.strokeRect(...box)
  line(context, points)
  if (tool === 'arrow') {
    const [left, right] = arrowHead(from, to, 14 * unit)
    line(context, [left, to, right])
  }
}
