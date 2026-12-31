export const ALERT_POSITIONS = [
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right'
] as const

/** 주 모니터에서 알림이 뜨는 자리. */
export type AlertPosition = (typeof ALERT_POSITIONS)[number]

/** 알림 창과 트레이의 설정. */
export interface AlertSettings {
  readonly enabled: boolean
  /** false면 보낸 사람만 보이고 내용은 가린다. */
  readonly showBody: boolean
  readonly sound: boolean
  /** 알림이 떠 있는 시간(초). 0이면 닫을 때까지 둔다. */
  readonly seconds: number
  readonly position: AlertPosition
  /** 창을 닫아도 앱을 끝내지 않고 트레이에 둔다. */
  readonly keepInTray: boolean
}

export const ALERT_SECONDS = [4, 7, 15, 0] as const

export const DEFAULT_ALERTS: AlertSettings = {
  enabled: true,
  showBody: true,
  sound: true,
  seconds: 7,
  position: 'bottom-right',
  keepInTray: true
}

/** 없거나 잘못된 값만 기본값으로 바꾼다. */
export function parseAlerts(raw: unknown): AlertSettings {
  const given = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const flag = (name: 'enabled' | 'showBody' | 'sound' | 'keepInTray'): boolean => {
    const value = given[name]
    return typeof value === 'boolean' ? value : DEFAULT_ALERTS[name]
  }
  return {
    enabled: flag('enabled'),
    showBody: flag('showBody'),
    sound: flag('sound'),
    seconds: ALERT_SECONDS.find((each) => each === given['seconds']) ?? DEFAULT_ALERTS.seconds,
    position: ALERT_POSITIONS.find((each) => each === given['position']) ?? DEFAULT_ALERTS.position,
    keepInTray: flag('keepInTray')
  }
}
