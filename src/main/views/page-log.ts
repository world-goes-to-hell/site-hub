import type { Session, WebContents } from 'electron'

/** 화면에서 난 문제. 가리지 않은 값이므로 main 밖으로는 제보 글로 만들어 보낸다. */
export interface PageProblems {
  readonly errors: readonly string[]
  readonly requests: readonly string[]
}

export interface PageLog {
  /** 화면의 콘솔 오류를 모은다. */
  watch(contents: WebContents): void
  /** 로그인 공간의 실패한 요청을 모은다. watch한 화면의 것만 남긴다. */
  watchRequests(target: Session): void
  problems(contents: WebContents): PageProblems
  /** 새로 생긴 오류를 바로 알려 준다. 돌려받은 함수를 부르면 그만둔다. */
  follow(contents: WebContents, listener: ProblemListener): () => void
}

/** source는 요청을 보낸 frame의 주소다. 알 수 없거나 콘솔 오류이면 null이다. */
export type ProblemListener = (
  kind: keyof PageProblems,
  text: string,
  source: string | null
) => void

export const LOG_LIMIT = 20
/** 가리기 전에 짧게 자르면 잘린 비밀값이 남는다. 여기서는 메모리만 아낀다. */
const TEXT_LIMIT = 4000
const FILE_LIMIT = 80
const NONE: PageProblems = { errors: [], requests: [] }
/** 그림이나 글꼴이 없는 것은 화면의 오류로 치지 않는다. */
const IGNORED_TYPES: ReadonlySet<string> = new Set(['image', 'font'])

interface RequestDetails {
  readonly webContentsId?: number
  readonly method: string
  readonly url: string
  readonly resourceType: string
  readonly frame?: { readonly url: string } | null
}

/** 이미 사라진 frame의 주소는 읽을 수 없다. */
function urlOf(frame: RequestDetails['frame']): string | null {
  try {
    return frame?.url || null
  } catch {
    return null
  }
}

/** 'https://…/js/app.js?v=3'은 'app.js'다. */
const fileName = (source: string): string =>
  (source.split(/[?#]/)[0].split('/').at(-1) ?? '').slice(0, FILE_LIMIT)

const shortened = (text: string): string => text.slice(0, TEXT_LIMIT)

export function createPageLog(): PageLog {
  /** 화면의 id마다 모은 것. 메모리에만 둔다. */
  let pages: ReadonlyMap<number, PageProblems> = new Map()
  const sessions = new WeakSet<Session>()
  let followers: ReadonlyMap<ProblemListener, number> = new Map()

  const add = (
    id: number,
    kind: keyof PageProblems,
    text: string,
    source: string | null
  ): void => {
    const page = pages.get(id)
    if (!page) return
    const items = [...page[kind], text].slice(-LOG_LIMIT)
    pages = new Map([...pages, [id, { ...page, [kind]: items }]])
    followers.forEach((followed, listener) => followed === id && listener(kind, text, source))
  }

  /** 문서의 응답은 두 곳에서 오므로 같은 것은 한 번만 적는다. */
  const addDocument = (id: number, status: number, url: string): void => {
    const text = `${status} 화면 ${shortened(url)}`
    if (!pages.get(id)?.requests.includes(text)) add(id, 'requests', text, url)
  }
  const addRequest = (details: RequestDetails, why: string): void => {
    const { webContentsId, method, url, resourceType, frame } = details
    if (webContentsId === undefined || IGNORED_TYPES.has(resourceType)) return
    // 화면을 여는 요청은 새로 열릴 화면의 것이다.
    const source = resourceType.endsWith('Frame') ? url : urlOf(frame)
    add(webContentsId, 'requests', `${why} ${method} ${shortened(url)}`, source)
  }

  return {
    watch(contents) {
      const { id } = contents
      pages = new Map([...pages, [id, NONE]])
      contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
        if (level !== 'error') return
        const where = sourceId ? ` (${fileName(sourceId)}:${lineNumber})` : ''
        add(id, 'errors', `${shortened(message)}${where}`, null)
      })
      // 새 문서가 자리 잡은 뒤에 비운다. 내려받기로 끝나는 이동에는 오지 않는다.
      // 오류 화면으로 열린 문서의 응답은 비운 뒤에 적는다. 요청의 끝은 이보다 먼저 올 수 있다.
      contents.on('did-navigate', (_event, url, status) => {
        pages = new Map([...pages, [id, NONE]])
        if (status >= 400) addDocument(id, status, url)
      })
      contents.once('destroyed', () => {
        pages = new Map([...pages].filter(([other]) => other !== id))
      })
    },
    watchRequests(target) {
      if (sessions.has(target)) return
      sessions.add(target)
      target.webRequest.onCompleted((details) => {
        const { statusCode, resourceType, webContentsId, url } = details
        if (statusCode < 400) return
        // 본문 없는 오류 응답에는 did-navigate가 오지 않을 수 있어 여기서도 적는다.
        if (resourceType !== 'mainFrame') addRequest(details, String(statusCode))
        else if (webContentsId !== undefined) addDocument(webContentsId, statusCode, url)
      })
      target.webRequest.onErrorOccurred((details) => {
        if (details.error !== 'net::ERR_ABORTED') addRequest(details, details.error)
      })
    },
    problems: (contents) => pages.get(contents.id) ?? NONE,
    follow({ id }, listener) {
      followers = new Map([...followers, [listener, id]])
      return () => {
        followers = new Map([...followers].filter(([other]) => other !== listener))
      }
    }
  }
}
