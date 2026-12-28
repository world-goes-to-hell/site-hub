// 앱 심볼(src/renderer/src/assets/app-symbol.svg)과 같은 모양으로 resources/icon.ico를 만든다.
// 실행: node scripts/make-icon.mjs
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeIco } from './icon-formats.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SIZES = [16, 24, 32, 48, 64, 128, 256]
/** 화소마다 가로세로로 나눠 보는 수. 모서리를 부드럽게 한다. */
const SAMPLES = 8
/** 심볼 SVG의 치수. */
const BOX = 64
const PLATE_RADIUS = 14
const TILE = 17
const TILE_GAP = 4
const TILE_RADIUS = 4.5
const NAVY = [0x24, 0x40, 0x61]
const WHITE = [0xff, 0xff, 0xff]
const SKY = [0x6f, 0xb1, 0xff]

function isInside({ x, y, width, radius }, px, py) {
  const dx = Math.max(x + radius - px, px - (x + width - radius), 0)
  const dy = Math.max(y + radius - py, py - (y + width - radius), 0)
  return dx * dx + dy * dy <= radius * radius
}

/** 네모의 가장자리를 화소에 맞춰, 작은 크기에서도 흐려지지 않게 한다. */
function shapesFor(size) {
  const scale = size / BOX
  const tile = Math.round(TILE * scale)
  const gap = Math.max(2, 2 * Math.round((TILE_GAP * scale) / 2))
  const start = (size - tile * 2 - gap) / 2
  const at = (column, row, color) => ({
    x: start + column * (tile + gap),
    y: start + row * (tile + gap),
    width: tile,
    radius: TILE_RADIUS * scale,
    color
  })
  const plate = { x: 0, y: 0, width: size, radius: PLATE_RADIUS * scale, color: NAVY }
  return [plate, at(0, 0, WHITE), at(1, 0, WHITE), at(0, 1, WHITE), at(1, 1, SKY)]
}

/** 화소 하나의 색. 심볼 밖의 표본은 투명하다. */
function pixel(shapes, x, y) {
  const points = Array.from({ length: SAMPLES ** 2 }, (_, index) => [
    x + ((index % SAMPLES) + 0.5) / SAMPLES,
    y + (Math.floor(index / SAMPLES) + 0.5) / SAMPLES
  ])
  const colors = points
    .map(([px, py]) => shapes.findLast((shape) => isInside(shape, px, py))?.color)
    .filter(Boolean)
  if (colors.length === 0) return [0, 0, 0, 0]
  const mean = [0, 1, 2].map((c) =>
    Math.round(colors.reduce((sum, color) => sum + color[c], 0) / colors.length)
  )
  return [...mean, Math.round((colors.length / points.length) * 255)]
}

function render(size) {
  const shapes = shapesFor(size)
  const pixels = Array.from({ length: size * size }, (_, index) =>
    pixel(shapes, index % size, Math.floor(index / size))
  )
  return { size, rgba: Buffer.from(pixels.flat()) }
}

writeFileSync(join(ROOT, 'resources/icon.ico'), encodeIco(SIZES.map(render)))
