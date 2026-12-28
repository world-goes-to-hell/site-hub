import type { ContentBounds } from './ipc-shell'

// 빠른 채팅 창이 버튼으로 소용돌이치며 빨려 들어가고, 열 때는 거꾸로 뿜어져 나오는 움직임.
// 말린 정도(amount)는 0이면 펼친 창, 1이면 모두 버튼 안이다.

export const SWIRL_IN_MS = 480
export const SWIRL_OUT_MS = 440
/** 다 펼친 그림이 실제 창으로 바뀌는 시간. */
export const SWIRL_FADE_MS = 120

export type SwirlKind = 'in' | 'out'

/** 버튼에서 가장 먼 곳이 이만큼 늦게 움직이기 시작한다. */
const LAG = 0.5
/** 버튼에 닿을 때까지 휘감기는 각도. */
const SPIN = Math.PI * 2

export const gathered = (kind: SwirlKind, progress: number): number =>
  kind === 'in' ? (1 - progress) ** 1.7 : progress ** 1.2

/**
 * 버튼에서 distance만큼 떨어진 곳(0은 버튼, 1은 가장 먼 모서리)이 버튼 쪽으로
 * 얼마나 다가갔고(scale) 얼마나 휘감겼는지(turn). 휘감기는 것은 버튼 가까이에서만 뚜렷하다.
 */
export function swirlRing(
  amount: number,
  distance: number
): { readonly scale: number; readonly turn: number } {
  const local = Math.max(0, Math.min(1, (amount - LAG * distance) / (1 - LAG)))
  const pulled = local ** 1.5
  return { scale: 1 - pulled, turn: SPIN * pulled ** 3 }
}

/** 앱 창 밖으로 잘리지 않게 빈 공간이 있는 쪽으로 휘감는다. 1은 시계 방향, -1은 반대다. */
export function swirlDirection(panel: ContentBounds, button: ContentBounds): 1 | -1 {
  const isLeft = panel.x + panel.width / 2 < button.x + button.width / 2
  const isAbove = panel.y + panel.height / 2 < button.y + button.height / 2
  const isBeside = panel.x + panel.width <= button.x || button.x + button.width <= panel.x
  return (isLeft === isAbove) === isBeside ? 1 : -1
}
