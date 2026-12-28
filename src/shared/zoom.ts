export type ZoomStep = 'in' | 'out' | 'reset'

const LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const
/** Chromium이 배율을 다른 단위로 바꿔 두어 생기는 오차. */
const SLACK = 0.005

export function nextZoom(factor: number, step: ZoomStep): number {
  if (step === 'reset') return 1
  const next =
    step === 'in'
      ? LEVELS.find((level) => level > factor + SLACK)
      : LEVELS.findLast((level) => level < factor - SLACK)
  return next ?? (step === 'in' ? LEVELS[LEVELS.length - 1] : LEVELS[0])
}

export const isZoom = (value: unknown): value is number =>
  typeof value === 'number' && value >= LEVELS[0] && value <= LEVELS[LEVELS.length - 1]
