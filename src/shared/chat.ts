import type { ContentBounds } from './ipc-shell'

/** 빠른 채팅의 버튼, 창 틀, 채팅 화면 자리. 모두 앱 창 기준이다. */
export interface ChatLayout {
  readonly button: ContentBounds
  readonly panel: ContentBounds
  readonly page: ContentBounds
}

export interface ChatSize {
  readonly width: number
  readonly height: number
}

/** 버튼을 둔 자리. 버튼이 움직일 수 있는 범위에서 0은 왼쪽·위, 1은 오른쪽·아래 끝이다. */
export interface ChatSpot {
  readonly x: number
  readonly y: number
}

/** 창에서 움직이지 않는 모서리. 버튼과 가까운 쪽이고, 크기는 반대쪽을 끌어 바꾼다. */
export interface ChatAnchor {
  readonly x: 'left' | 'right'
  readonly y: 'top' | 'bottom'
}

/** 버튼을 끄는 동작. dx, dy는 누른 곳에서 움직인 거리다. */
export interface ChatMove {
  readonly phase: 'start' | 'move' | 'end'
  readonly dx: number
  readonly dy: number
}

/** 창 틀의 테두리를 끄는 동작. */
export interface ChatResize extends ChatMove {
  readonly edge: 'width' | 'height' | 'corner'
}

export interface ChatSituation {
  /** 빠른 채팅으로 고른 사이트. null이면 사용 안 함이다. */
  readonly siteId: string | null
  /** 보고 있는 탭의 사이트. */
  readonly activeSiteId: string | null
  readonly overlayOpen: boolean
  /** 사용자가 창을 열어 두었다. */
  readonly open: boolean
}

const BUTTON = 56
const MARGIN = 16
const GAP = 8
export const DEFAULT_CHAT_SIZE: ChatSize = { width: 390, height: 720 }
export const DEFAULT_CHAT_SPOT: ChatSpot = { x: 1, y: 1 }
const MIN_SIZE: ChatSize = { width: 320, height: 400 }
/** 창 틀의 머리 높이와 나머지 세 변의 여백. chat.html의 CSS와 맞춘다. */
const HEAD = 44
const PADDING = 6

const atLeastZero = (value: number): number => Math.max(0, value)

/** 버튼의 왼쪽 위가 움직일 수 있는 거리. */
function travel({ width, height }: ContentBounds): ChatSize {
  return {
    width: atLeastZero(width - BUTTON - MARGIN * 2),
    height: atLeastZero(height - BUTTON - MARGIN * 2)
  }
}

function buttonAt(area: ContentBounds, spot: ChatSpot): ContentBounds {
  const free = travel(area)
  return {
    x: area.x + MARGIN + Math.round(free.width * spot.x),
    y: area.y + MARGIN + Math.round(free.height * spot.y),
    width: BUTTON,
    height: BUTTON
  }
}

const slid = (from: number, delta: number, free: number): number =>
  free === 0 ? from : Math.max(0, Math.min(1, from + delta / free))

/** start는 끌기 전의 자리다. */
export function moveChatButton(
  start: ChatSpot,
  { dx, dy }: Pick<ChatMove, 'dx' | 'dy'>,
  area: ContentBounds
): ChatSpot {
  const free = travel(area)
  return { x: slid(start.x, dx, free.width), y: slid(start.y, dy, free.height) }
}

export function chatAnchor(spot: ChatSpot): ChatAnchor {
  return { x: spot.x < 0.5 ? 'left' : 'right', y: spot.y < 0.5 ? 'top' : 'bottom' }
}

/** 버튼 위아래로 이만큼도 쓸 수 없으면 옆에 연다. 전체 높이에 대한 비율이다. */
const ENOUGH_HEIGHT = 0.6

/** 창의 고정된 모서리(x, y)와 창이 쓸 수 있는 가장 큰 크기. */
function panelPlace(
  area: ContentBounds,
  spot: ChatSpot
): { readonly x: number; readonly y: number; readonly room: ChatSize } {
  const button = buttonAt(area, spot)
  const anchor = chatAnchor(spot)
  const left = area.x + MARGIN
  const top = area.y + MARGIN
  const right = area.x + area.width - MARGIN
  const bottom = area.y + area.height - MARGIN
  const place = (x: number, y: number) => ({
    x,
    y,
    room: {
      width: atLeastZero(Math.min(right - left, anchor.x === 'right' ? x - left : right - x)),
      height: atLeastZero(Math.min(bottom - top, anchor.y === 'bottom' ? y - top : bottom - y))
    }
  })
  const stacked = place(
    anchor.x === 'right' ? button.x + BUTTON : button.x,
    anchor.y === 'bottom' ? button.y - GAP : button.y + BUTTON + GAP
  )
  if (stacked.room.height >= (bottom - top) * ENOUGH_HEIGHT) return stacked
  const beside = place(
    anchor.x === 'right' ? button.x - GAP : button.x + BUTTON + GAP,
    anchor.y === 'bottom' ? bottom : top
  )
  return beside.room.width >= MIN_SIZE.width ? beside : stacked
}

export function chatLayout(
  area: ContentBounds,
  size: ChatSize = DEFAULT_CHAT_SIZE,
  spot: ChatSpot = DEFAULT_CHAT_SPOT
): ChatLayout {
  const button = buttonAt(area, spot)
  const anchor = chatAnchor(spot)
  const { x, y, room } = panelPlace(area, spot)
  const panelWidth = Math.min(size.width, room.width)
  const panelHeight = Math.min(size.height, room.height)
  const panel = {
    x: anchor.x === 'right' ? x - panelWidth : x,
    y: anchor.y === 'bottom' ? y - panelHeight : y,
    width: panelWidth,
    height: panelHeight
  }
  const page = {
    x: panel.x + PADDING,
    y: panel.y + HEAD,
    width: atLeastZero(panel.width - PADDING * 2),
    height: atLeastZero(panel.height - HEAD - PADDING)
  }
  return { button, panel, page }
}

/** 잠시 줄어든 창은 이만큼 넘게 줄여야 줄이려는 것으로 본다. 모서리를 끌 때의 흔들림을 거른다. */
const SHRUNK_SLACK = 8

/** 끌지 않았거나 조절할 자리가 없으면 고른 크기를 그대로 둔다. 잠시 줄어든 크기가 저장되지 않는다. */
function resizeSide(chosen: number, delta: number, min: number, room: number): number {
  if (delta === 0 || room < min) return chosen
  if (chosen > room && delta < SHRUNK_SLACK) return chosen
  return Math.max(min, Math.min(room, Math.round(Math.min(chosen, room) - delta)))
}

/** 고정된 모서리의 반대쪽으로 끌면 커진다. start는 끌기 전에 고른 크기다. */
export function resizeChat(
  start: ChatSize,
  { edge, dx, dy }: ChatResize,
  area: ContentBounds,
  spot: ChatSpot = DEFAULT_CHAT_SPOT
): ChatSize {
  const { room } = panelPlace(area, spot)
  const anchor = chatAnchor(spot)
  const across = anchor.x === 'right' ? dx : -dx
  const down = anchor.y === 'bottom' ? dy : -dy
  return {
    width: resizeSide(start.width, edge === 'height' ? 0 : across, MIN_SIZE.width, room.width),
    height: resizeSide(start.height, edge === 'width' ? 0 : down, MIN_SIZE.height, room.height)
  }
}

export function isChatSize(value: unknown): value is ChatSize {
  if (typeof value !== 'object' || value === null) return false
  const { width, height } = value as Partial<Record<keyof ChatSize, unknown>>
  return (
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    (width as number) >= MIN_SIZE.width &&
    (height as number) >= MIN_SIZE.height
  )
}

const isFraction = (value: unknown): boolean =>
  typeof value === 'number' && value >= 0 && value <= 1

export function isChatSpot(value: unknown): value is ChatSpot {
  if (typeof value !== 'object' || value === null) return false
  const { x, y } = value as Partial<Record<keyof ChatSpot, unknown>>
  return isFraction(x) && isFraction(y)
}

const PHASES: readonly unknown[] = ['start', 'move', 'end']
const EDGES: readonly unknown[] = ['width', 'height', 'corner']

/** 버튼 화면에서 온 값을 확인한다. 약속과 다르면 null이다. */
export function parseChatMove(raw: unknown): ChatMove | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { phase, dx, dy } = raw as Partial<Record<keyof ChatMove, unknown>>
  if (!PHASES.includes(phase) || !Number.isFinite(dx) || !Number.isFinite(dy)) return null
  return { phase, dx, dy } as ChatMove
}

/** 창 틀 화면에서 온 값을 확인한다. 약속과 다르면 null이다. */
export function parseChatResize(raw: unknown): ChatResize | null {
  const move = parseChatMove(raw)
  const { edge } = (raw ?? {}) as { readonly edge?: unknown }
  return move && EDGES.includes(edge) ? { ...move, edge: edge as ChatResize['edge'] } : null
}

export function chatVisibility({ siteId, activeSiteId, overlayOpen, open }: ChatSituation): {
  readonly button: boolean
  readonly panel: boolean
} {
  const button = siteId !== null && siteId !== activeSiteId && !overlayOpen
  return { button, panel: button && open }
}

const RETRY_FIRST_MS = 30_000
const RETRY_MAX_MS = 300_000

/** 뒤에서 열다 실패하면 점점 뜸하게 다시 시도한다. attempt는 0부터다. */
export function retryDelay(attempt: number): number {
  return Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** attempt)
}
