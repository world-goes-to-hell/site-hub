/** 알림 창과 트레이의 설정. */
export interface AlertSettings {
  readonly enabled: boolean
  /** false면 보낸 사람만 보이고 내용은 가린다. */
  readonly showBody: boolean
  readonly sound: boolean
  /** 알림이 떠 있는 시간(초). 0이면 닫을 때까지 둔다. */
  readonly seconds: number
  /** 창을 닫아도 앱을 끝내지 않고 트레이에 둔다. */
  readonly keepInTray: boolean
}

export const ALERT_SECONDS = [4, 7, 15, 0] as const

export const DEFAULT_ALERTS: AlertSettings = {
  enabled: true,
  showBody: true,
  sound: true,
  seconds: 7,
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
    keepInTray: flag('keepInTray')
  }
}
