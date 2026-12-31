import { expect, it } from 'vitest'
import { DEFAULT_ALERTS, parseAlerts } from './alerts'

it('없거나 잘못된 값만 기본값으로 바꾼다', () => {
  expect(parseAlerts(undefined)).toEqual(DEFAULT_ALERTS)
  const saved = { enabled: false, showBody: 'no', sound: false, seconds: 3, keepInTray: false }
  expect(parseAlerts(saved)).toEqual({ ...DEFAULT_ALERTS, enabled: false, sound: false, keepInTray: false })
  expect(parseAlerts({ seconds: 0 }).seconds).toBe(0)
  expect(parseAlerts({ position: 'top-left' }).position).toBe('top-left')
  expect(parseAlerts({ position: 'middle' }).position).toBe('bottom-right')
})
