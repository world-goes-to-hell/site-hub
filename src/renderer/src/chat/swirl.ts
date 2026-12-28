import type { ChatSwirl } from '../../../shared/ipc-chat'
import {
  gathered,
  SWIRL_FADE_MS,
  SWIRL_IN_MS,
  SWIRL_OUT_MS,
  swirlDirection,
  swirlRing
} from '../../../shared/swirl'

/** 버튼을 둘러싼 이만큼의 원으로 나누어 원마다 다르게 당기고 돌린다. */
const RINGS = 240
/** 창 틀의 모양. chat.css와 맞춘다. */
const RADIUS = 12
const HEAD_LINE = 44
const FRAME_COLORS = {
  light: { fill: '#f4f6f8', ink: '#22405f' },
  dark: { fill: '#181d23', ink: '#c3d5ec' }
}
const dark = window.matchMedia('(prefers-color-scheme: dark)')
/** 버튼의 색. */
const INK = '#22405f'

function contextOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('그림을 그릴 수 없습니다.')
  return context
}

async function decode(image: Uint8Array<ArrayBuffer> | null): Promise<ImageBitmap | null> {
  if (!image) return null
  return createImageBitmap(new Blob([image], { type: 'image/jpeg' })).catch(() => null)
}

/** 비틀 창의 그림. 찍은 것이 없으면 빈 창을 그린다. */
async function paintPanel(swirl: ChatSwirl, ratio: number): Promise<HTMLCanvasElement> {
  const { panel, page, title } = swirl
  const [frameShot, pageShot] = await Promise.all([decode(swirl.frameShot), decode(swirl.pageShot)])
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(panel.width * ratio))
  canvas.height = Math.max(1, Math.round(panel.height * ratio))
  const context = contextOf(canvas)
  context.scale(ratio, ratio)
  context.beginPath()
  context.roundRect(0, 0, panel.width, panel.height, RADIUS)
  context.clip()
  const colors = FRAME_COLORS[dark.matches ? 'dark' : 'light']
  context.fillStyle = colors.fill
  context.fillRect(0, 0, panel.width, panel.height)
  if (frameShot) context.drawImage(frameShot, 0, 0, panel.width, panel.height)
  else {
    context.fillStyle = colors.ink
    context.font = "700 14px Pretendard, 'Malgun Gothic', sans-serif"
    context.textBaseline = 'middle'
    context.fillText(title, 15, HEAD_LINE / 2)
  }
  const at = [page.x - panel.x, page.y - panel.y, page.width, page.height] as const
  context.fillStyle = '#fff'
  context.fillRect(...at)
  if (pageShot) context.drawImage(pageShot, ...at)
  return canvas
}

/** 버튼에서 창의 가장 먼 모서리까지의 거리. */
function reachOf({ panel, button }: ChatSwirl, x: number, y: number): number {
  const across = Math.max(Math.abs(panel.x - x), Math.abs(panel.x + panel.width - x))
  const down = Math.max(Math.abs(panel.y - y), Math.abs(panel.y + panel.height - y))
  return Math.max(button.width, Math.hypot(across, down))
}

function drawSwirl(
  context: CanvasRenderingContext2D,
  texture: HTMLCanvasElement,
  swirl: ChatSwirl,
  amount: number
): void {
  const { panel, button, area } = swirl
  const x = button.x + button.width / 2
  const y = button.y + button.height / 2
  const reach = reachOf(swirl, x, y)
  const direction = swirlDirection(panel, button)
  context.clearRect(0, 0, area.width, area.height)
  const rings = amount === 0 ? 1 : RINGS
  const radiusOf = (ring: number): number =>
    (reach * ring * swirlRing(amount, ring / rings).scale) / rings
  for (let ring = rings; ring > 0; ring -= 1) {
    const outer = radiusOf(ring)
    if (outer < 1) break
    const { scale, turn } = swirlRing(amount, ring / rings)
    context.save()
    context.beginPath()
    context.arc(x, y, outer + 1, 0, Math.PI * 2)
    // 고리만 그린다. 경계에 틈이 보이지 않게 안쪽으로 조금 겹친다.
    context.arc(x, y, Math.max(0, radiusOf(ring - 1) - 1), 0, Math.PI * 2)
    context.clip('evenodd')
    context.translate(x, y)
    context.rotate(turn * direction)
    context.scale(scale, scale)
    context.drawImage(texture, panel.x - x, panel.y - y, panel.width, panel.height)
    context.restore()
  }
  tint(context, swirl, { x, y, amount })
}

/** 버튼 가까이에서는 버튼의 색으로 물든다. */
function tint(
  context: CanvasRenderingContext2D,
  { button, area }: ChatSwirl,
  { x, y, amount }: { readonly x: number; readonly y: number; readonly amount: number }
): void {
  const ink = context.createRadialGradient(x, y, button.width / 2, x, y, button.width * 3)
  ink.addColorStop(0, INK)
  ink.addColorStop(1, `${INK}00`)
  context.save()
  context.globalCompositeOperation = 'source-atop'
  context.globalAlpha = Math.min(1, amount * 2)
  context.fillStyle = ink
  context.fillRect(0, 0, area.width, area.height)
  context.restore()
}

/** 0부터 1까지 그린다. 다른 움직임이 시작되면 false로 끝난다. */
function animate(ms: number, isCurrent: () => boolean, draw: (progress: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const startedAt = performance.now()
    const step = (): void => {
      if (!isCurrent()) return resolve(false)
      const progress = Math.min(1, (performance.now() - startedAt) / ms)
      draw(progress)
      if (progress < 1) requestAnimationFrame(step)
      // 마지막 그림이 화면에 나온 뒤에 알린다.
      else requestAnimationFrame(() => resolve(isCurrent()))
    }
    step()
  })
}

/** done에는 끝난 단계의 번호를 준다. 첫 단계는 swirl.id, 다음 단계는 그보다 1이 크다. */
export function createSwirl(canvas: HTMLCanvasElement, done: (id: number) => void) {
  const context = contextOf(canvas)
  let current = 0

  return async (swirl: ChatSwirl): Promise<void> => {
    current = swirl.id
    const isCurrent = (): boolean => current === swirl.id
    const ratio = window.devicePixelRatio
    const texture = await paintPanel(swirl, ratio)
    if (!isCurrent()) return
    const { width, height } = swirl.area
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    canvas.style.opacity = '1'
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    const draw = (progress: number): void =>
      drawSwirl(context, texture, swirl, gathered(swirl.kind, progress))
    const fade = (progress: number): void => {
      canvas.style.opacity = String(1 - progress)
    }
    const opening = swirl.kind === 'in'
    if (!(await animate(opening ? SWIRL_IN_MS : 1, isCurrent, opening ? draw : () => draw(0)))) return
    done(swirl.id)
    if (!(await animate(opening ? SWIRL_FADE_MS : SWIRL_OUT_MS, isCurrent, opening ? fade : draw))) return
    // 다음에 보일 때 지난 그림이 비치지 않게 지운다.
    context.clearRect(0, 0, width, height)
    done(swirl.id + 1)
  }
}
