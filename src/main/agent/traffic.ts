type Params = Readonly<Record<string, unknown>>

/**
 * 화면의 내용을 바꾸지 않거나 끝나지 않는 요청. 문서는 다른 프로세스로 옮겨 가면 끝났다는 신호가 오지 않으므로
 * 화면이 열리는 중인지로 본다.
 */
const IGNORED: ReadonlySet<unknown> = new Set([
  ...['Document', 'Image', 'Media', 'Font', 'Ping', 'EventSource', 'WebSocket']
])

/** 페이지가 응답의 본문을 읽지 않으면 끝났다는 신호가 오지 않는다. */
const QUIET_MS = 500

interface Open {
  readonly order: number
  readonly frameId?: unknown
  readonly loaderId?: unknown
  /** 응답이나 데이터를 마지막으로 받은 때. */
  readonly heardAt?: number
}

export interface Traffic {
  /** CDP의 Network와 Page 이벤트를 넘긴다. */
  onEvent(method: string, params: Params): void
  /** 지금까지 시작한 요청의 수. isBusy에 준다. */
  mark(): number
  /** 표시한 뒤에 시작한 요청이 아직 끝나지 않았다. */
  isBusy(mark: number): boolean
}

export function createTraffic(now: () => number = Date.now): Traffic {
  let started = 0
  let open: ReadonlyMap<unknown, Open> = new Map()
  return {
    onEvent(method, params) {
      const { requestId, type, frameId, loaderId } = params
      if (method === 'Network.requestWillBeSent') {
        // 다른 주소로 넘어간 요청은 같은 번호로 다시 온다.
        if (IGNORED.has(type) || open.has(requestId)) return
        started += 1
        open = new Map([...open, [requestId, { order: started, frameId, loaderId }]])
      } else if (method === 'Network.responseReceived' || method === 'Network.dataReceived') {
        const found = open.get(requestId)
        if (found) open = new Map([...open, [requestId, { ...found, heardAt: now() }]])
      } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
        open = new Map([...open].filter(([id]) => id !== requestId))
      } else if (method === 'Page.frameDetached') {
        open = new Map([...open].filter(([, each]) => each.frameId !== frameId))
      } else if (method === 'Page.frameNavigated') {
        // 떠난 문서의 요청은 끝났다는 신호가 오지 않을 수 있다.
        const frame = params['frame'] as { id: string; loaderId?: string; parentId?: string }
        const isLeft = (each: Open): boolean =>
          each.loaderId !== frame.loaderId &&
          (frame.parentId === undefined || each.frameId === frame.id)
        open = new Map([...open].filter(([, each]) => !isLeft(each)))
      }
    },
    mark: () => started,
    isBusy: (mark) =>
      [...open.values()].some(
        ({ order, heardAt }) => order > mark && (heardAt === undefined || now() - heardAt < QUIET_MS)
      )
  }
}
