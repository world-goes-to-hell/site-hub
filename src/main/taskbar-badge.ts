import type { NativeImage } from 'electron'

/** 작업 표시줄에 얹는 그림의 한 변(px). 화면에서는 16px로 보인다. */
export const BADGE_SIZE = 32

/** BGRA 순서다. */
const RED = [0x2b, 0x35, 0xd9, 0xff]
const WHITE = [0xff, 0xff, 0xff, 0xff]

/** 가로 3, 세로 5칸의 글자. 한 줄을 3비트로 적는다. */
const GLYPHS: Readonly<Record<string, readonly number[]>> = {
  '0': [7, 5, 5, 5, 7],
  '1': [2, 6, 2, 2, 7],
  '2': [7, 1, 7, 4, 7],
  '3': [7, 1, 7, 1, 7],
  '4': [5, 5, 7, 1, 1],
  '5': [7, 4, 7, 1, 7],
  '6': [7, 4, 7, 5, 7],
  '7': [7, 1, 1, 1, 1],
  '8': [7, 5, 7, 5, 7],
  '9': [7, 5, 7, 1, 7],
  '+': [0, 2, 7, 2, 0]
}
const GLYPH_WIDTH = 3
const GLYPH_HEIGHT = 5
/** 글자 수마다 한 칸의 크기. 셋이어도 원 안에 들어간다. */
const SCALE = [4, 3, 2]

export function badgeText(total: number): string {
  if (total <= 0) return ''
  return total > 99 ? '99+' : String(total)
}

/** 글자가 (x, y)를 덮는지 본다. 가운데에 놓고 글자 사이는 한 칸 띄운다. */
function isInk(text: string, x: number, y: number): boolean {
  const scale = SCALE[text.length - 1]
  const width = (text.length * (GLYPH_WIDTH + 1) - 1) * scale
  const column = Math.floor((x - Math.floor((BADGE_SIZE - width) / 2)) / scale)
  const row = Math.floor((y - Math.floor((BADGE_SIZE - GLYPH_HEIGHT * scale) / 2)) / scale)
  if (column < 0 || row < 0 || row >= GLYPH_HEIGHT) return false
  const index = Math.floor(column / (GLYPH_WIDTH + 1))
  const inGlyph = column % (GLYPH_WIDTH + 1)
  if (index >= text.length || inGlyph === GLYPH_WIDTH) return false
  return (GLYPHS[text[index]][row] & (1 << (GLYPH_WIDTH - 1 - inGlyph))) !== 0
}

/** 빨간 원에 흰 글자를 그린 BGRA 그림. */
export function badgeBitmap(text: string): Buffer {
  const bitmap = Buffer.alloc(BADGE_SIZE * BADGE_SIZE * 4)
  const radius = BADGE_SIZE / 2
  for (let y = 0; y < BADGE_SIZE; y += 1) {
    for (let x = 0; x < BADGE_SIZE; x += 1) {
      if (Math.hypot(x + 0.5 - radius, y + 0.5 - radius) > radius) continue
      bitmap.set(isInk(text, x, y) ? WHITE : RED, (y * BADGE_SIZE + x) * 4)
    }
  }
  return bitmap
}

export interface BadgeWindow {
  isDestroyed(): boolean
  setOverlayIcon(overlay: NativeImage | null, description: string): void
}

export interface TaskbarBadge {
  /** 사이트마다의 안 읽은 수를 더해 보인다. */
  show(unread: Readonly<Record<string, number>>): void
  /** 숨겼던 창이 다시 나타나면 작업 표시줄의 버튼이 새로 생겨 다시 얹어야 한다. */
  redraw(): void
}

export function createTaskbarBadge(
  window: BadgeWindow,
  toImage: (bitmap: Buffer) => NativeImage
): TaskbarBadge {
  let shown = ''
  const draw = (): void => {
    if (window.isDestroyed()) return
    if (!shown) return window.setOverlayIcon(null, '')
    window.setOverlayIcon(toImage(badgeBitmap(shown)), `안 읽은 알림 ${shown}개`)
  }
  return {
    redraw() {
      if (shown) draw()
    },
    show(unread) {
      const total = Object.values(unread).reduce((sum, count) => sum + count, 0)
      const text = badgeText(total)
      if (text === shown || window.isDestroyed()) return
      shown = text
      draw()
    }
  }
}
