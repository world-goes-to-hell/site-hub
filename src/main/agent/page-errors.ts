import { parseWebUrl } from '../../shared/url-match'

type Params = Readonly<Record<string, unknown>>

/** 지금 그 frame에 열린 문서. */
export interface LiveFrame {
  readonly url: string
  readonly parentId?: string
}

/** frames는 오류를 낸 frame부터 최상위까지다. 알 수 없으면 null이다. */
export type ErrorListener = (text: string, frames: readonly LiveFrame[] | null) => void

export interface PageErrors {
  /** CDP의 Page와 Runtime 이벤트를 넘긴다. */
  onEvent(method: string, params: Params, sessionId?: string): void
}

interface Thrown {
  readonly text: string
  readonly executionContextId?: number
  readonly exception?: { readonly description?: string }
}

const textOf = ({ value, description }: { value?: unknown; description?: string }): string =>
  value === undefined ? (description ?? '') : String(value)

/** 이동을 놓쳐 이전 주소가 남아 있으면 실제 출처와 다르다. 빈 화면은 그것을 만든 화면의 출처를 쓴다. */
function isFrom(chain: readonly LiveFrame[], origin: string): boolean {
  const web = chain.map(({ url }) => parseWebUrl(url)).find((url) => url !== null)
  const isOpaque = parseWebUrl(origin) === null
  return web?.origin === origin || (isOpaque && parseWebUrl(chain[0].url) === null)
}

/**
 * 콘솔 오류를 낸 frame과 함께 알린다.
 * Electron의 console-message는 같은 프로세스의 iframe에서 난 오류도 바깥 화면의 것으로 알려 주어 쓸 수 없다.
 */
export function createPageErrors(listener: ErrorListener): PageErrors {
  let frames: ReadonlyMap<string, LiveFrame> = new Map()
  /** 실행 환경의 번호마다 그 frame. 번호는 연결마다 따로 센다. */
  let owners: ReadonlyMap<string, { frameId: string; origin: string }> = new Map()
  const keyOf = (id: unknown, sessionId = ''): string => `${sessionId} ${String(id)}`

  const chainOf = (id: string): readonly LiveFrame[] | null => {
    const frame = frames.get(id)
    if (!frame) return null
    if (frame.parentId === undefined) return [frame]
    const outer = chainOf(frame.parentId)
    return outer && [frame, ...outer]
  }
  const tell = (text: string, contextId: unknown, sessionId?: string): void => {
    const owner = owners.get(keyOf(contextId, sessionId))
    const chain = owner ? chainOf(owner.frameId) : null
    listener(text, owner && chain && isFrom(chain, owner.origin) ? chain : null)
  }
  return {
    onEvent(method, params, sessionId) {
      switch (method) {
        case 'Page.frameNavigated': {
          const { id, url, parentId } = params['frame'] as LiveFrame & { id: string }
          frames = new Map([...frames, [id, { url, parentId: parentId ?? frames.get(id)?.parentId }]])
          return
        }
        case 'Page.navigatedWithinDocument': {
          const id = String(params['frameId'])
          const known = frames.get(id)
          if (known) frames = new Map([...frames, [id, { ...known, url: String(params['url']) }]])
          return
        }
        case 'Runtime.executionContextCreated': {
          const { id, origin, auxData } = params['context'] as {
            id: number
            origin: string
            auxData?: { frameId?: string }
          }
          if (auxData?.frameId) {
            owners = new Map([...owners, [keyOf(id, sessionId), { frameId: auxData.frameId, origin }]])
          }
          return
        }
        case 'Runtime.executionContextDestroyed': {
          const gone = keyOf(params['executionContextId'], sessionId)
          owners = new Map([...owners].filter(([key]) => key !== gone))
          return
        }
        case 'Runtime.consoleAPICalled': {
          if (params['type'] !== 'error' && params['type'] !== 'assert') return
          const args = params['args'] as readonly { value?: unknown; description?: string }[]
          return tell(args.map(textOf).join(' '), params['executionContextId'], sessionId)
        }
        case 'Runtime.exceptionThrown': {
          const thrown = params['exceptionDetails'] as Thrown
          const text = thrown.exception?.description ?? thrown.text
          return tell(text, thrown.executionContextId, sessionId)
        }
      }
    }
  }
}
