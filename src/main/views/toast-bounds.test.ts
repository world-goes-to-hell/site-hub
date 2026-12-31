import { expect, it } from 'vitest'
import type { AlertPosition } from '../../shared/alerts'
import { toastBounds } from './toast-bounds'

const area = { x: -1920, y: 40, width: 1920, height: 1000 }

it.each<[AlertPosition, number, number]>([
  ['top-left', -1920, 40],
  ['top-center', -1144, 40],
  ['top-right', -368, 40],
  ['bottom-left', -1920, 834],
  ['bottom-center', -1144, 834],
  ['bottom-right', -368, 834]
])('%s에 두 장을 띄운다', (position, x, y) => {
  expect(toastBounds(area, 2, position)).toEqual({ x, y, width: 368, height: 206 })
})
