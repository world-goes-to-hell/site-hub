import type { AlertPosition } from '../../shared/alerts'
import { TOAST_SIZE } from '../../shared/ipc-toast'

interface Area {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 작업 표시줄을 뺀 화면에서 카드 count장을 담는 창의 자리. */
export function toastBounds(workArea: Area, count: number, position: AlertPosition): Area {
  const { margin, gap } = TOAST_SIZE
  const width = TOAST_SIZE.width + margin * 2
  const height = count * (TOAST_SIZE.height + gap) - gap + margin * 2
  const [vertical, horizontal] = position.split('-')
  const spare = workArea.width - width
  const left = { left: 0, center: Math.round(spare / 2), right: spare }[horizontal as 'left' | 'center' | 'right']
  return {
    x: workArea.x + left,
    y: vertical === 'top' ? workArea.y : workArea.y + workArea.height - height,
    width,
    height
  }
}
