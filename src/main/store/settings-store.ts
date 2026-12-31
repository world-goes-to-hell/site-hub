import { join } from 'node:path'
import { DEFAULT_ALERTS, parseAlerts, type AlertSettings } from '../../shared/alerts'
import { isChatSize, isChatSpot, type ChatSize, type ChatSpot } from '../../shared/chat'
import { DEFAULT_THEME, isTheme, type Theme } from '../../shared/theme'
import { isZoom } from '../../shared/zoom'
import { readJson, writeJson } from './json-file'
import { isRecord } from './list-file'

export interface SettingsStore {
  /** 빠른 채팅으로 고른 사이트. 없으면 null. */
  chatSiteId(): string | null
  setChatSite(siteId: string | null): Promise<void>
  /** 빠른 채팅 창의 크기. 바꾼 적이 없으면 null. */
  chatSize(): ChatSize | null
  setChatSize(size: ChatSize): Promise<void>
  /** 빠른 채팅 버튼의 자리. 옮긴 적이 없으면 null. */
  chatSpot(): ChatSpot | null
  setChatSpot(spot: ChatSpot): Promise<void>
  /** 사이트 화면의 배율. 바꾼 적이 없으면 null. */
  zoomOf(siteId: string): number | null
  setZoom(siteId: string, factor: number): Promise<void>
  theme(): Theme
  setTheme(theme: Theme): Promise<void>
  alerts(): AlertSettings
  setAlerts(alerts: AlertSettings): Promise<void>
  /** 창을 닫아도 앱이 남는다고 알려 준 적이 있다. */
  isTrayTold(): boolean
  setTrayTold(): Promise<void>
  /** AI가 별도 창에서 사이트를 조작해도 된다. */
  agentControl(): boolean
  setAgentControl(enabled: boolean): Promise<void>
}

interface Settings {
  readonly chatSiteId: string | null
  readonly chatSize: ChatSize | null
  readonly chatSpot: ChatSpot | null
  /** 사이트 id마다의 배율. 100%인 사이트는 넣지 않는다. */
  readonly zoom: Readonly<Record<string, number>>
  readonly theme: Theme
  readonly alerts: AlertSettings
  readonly trayTold: boolean
  readonly agentControl: boolean
}

const DEFAULTS: Settings = {
  chatSiteId: null,
  chatSize: null,
  chatSpot: null,
  zoom: {},
  theme: DEFAULT_THEME,
  alerts: DEFAULT_ALERTS,
  trayTold: false,
  agentControl: false
}

const onlyZooms = (raw: object): Readonly<Record<string, number>> =>
  Object.fromEntries(Object.entries(raw).filter(([, factor]) => isZoom(factor) && factor !== 1))

function parse(raw: unknown): Settings | null {
  if (!isRecord(raw)) return null
  const { chatSiteId, chatSize, chatSpot, zoom, theme, alerts, trayTold, agentControl } = raw
  if (chatSiteId !== null && typeof chatSiteId !== 'string') return null
  // 크기나 자리가 없는 예전 파일도 고른 사이트는 살린다.
  return {
    chatSiteId,
    chatSize: isChatSize(chatSize) ? chatSize : null,
    chatSpot: isChatSpot(chatSpot) ? chatSpot : null,
    zoom: isRecord(zoom) ? onlyZooms(zoom) : {},
    theme: isTheme(theme) ? theme : DEFAULT_THEME,
    alerts: parseAlerts(alerts),
    trayTold: trayTold === true,
    agentControl: agentControl === true
  }
}

/** 잃어도 다시 고르면 되는 값이라, 손상되면 알리지 않고 기본값으로 시작한다. */
export async function createSettingsStore(dir: string): Promise<SettingsStore> {
  const path = join(dir, 'settings.json')
  let current = (await readJson(path, DEFAULTS, parse)).data
  let tail: Promise<unknown> = Promise.resolve()

  const update = (change: (before: Settings) => Partial<Settings>): Promise<void> => {
    const done = tail.then(async () => {
      const next = { ...current, ...change(current) }
      await writeJson(path, next)
      current = next
    })
    tail = done.catch(() => undefined)
    return done
  }
  const save = (change: Partial<Settings>): Promise<void> => update(() => change)

  return {
    chatSiteId: () => current.chatSiteId,
    setChatSite: (chatSiteId) => save({ chatSiteId }),
    chatSize: () => current.chatSize,
    setChatSize: (chatSize) => save({ chatSize }),
    chatSpot: () => current.chatSpot,
    setChatSpot: (chatSpot) => save({ chatSpot }),
    zoomOf: (siteId) => (Object.hasOwn(current.zoom, siteId) ? current.zoom[siteId] : null),
    setZoom: (siteId, factor) =>
      update(({ zoom }) => ({ zoom: onlyZooms({ ...zoom, [siteId]: factor }) })),
    theme: () => current.theme,
    setTheme: (theme) => save({ theme }),
    alerts: () => current.alerts,
    setAlerts: (alerts) => save({ alerts }),
    isTrayTold: () => current.trayTold,
    setTrayTold: () => save({ trayTold: true }),
    agentControl: () => current.agentControl,
    setAgentControl: (agentControl) => save({ agentControl })
  }
}
