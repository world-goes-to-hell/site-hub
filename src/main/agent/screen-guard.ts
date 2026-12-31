import type { BaseWindow, WebContents } from 'electron'
import { maskUrl } from '../../shared/report-text'
import { parseWebUrl } from '../../shared/url-match'
import { watchContents } from '../views/site-contents'

export interface ScreenGuardDeps {
  readonly window: BaseWindow
  onNavigated(url: string, sameDocument: boolean): void
  /** AI에게 알릴 일. */
  note(text: string): void
  /** 화면에서 온 이 주소를 AI에게 보여도 된다. */
  canShow(url: string): boolean
  /** AI의 요청을 처리하는 중이면 저장하지 않은 화면을 떠날지 대신 답한다. 아니면 undefined다. */
  askLeave(): (() => boolean) | undefined
}

/** 등록한 주소와 관계없이 허용한다. 읽는 권한은 없다. 전체 화면은 위쪽 띠를 가리므로 막는다. */
const HARMLESS: ReadonlySet<string> = new Set(['clipboard-sanitized-write'])
const BAD_CERTIFICATE =
  '믿을 수 없는 인증서라 막았습니다. 사용자가 자기 탭에서 이 사이트를 열어 인증서를 허용해야 합니다.'

/** 권한, 내려받기, 새 창을 막고, 막은 일을 알린다. */
export function guardScreen(contents: WebContents, deps: ScreenGuardDeps): void {
  const { session } = contents
  // 막힌 화면이 주소에 글자를 담아 보낼 수 있다.
  const shown = (url: string): string => {
    if (!url || url === 'about:blank') return '빈 창'
    const web = parseWebUrl(url)
    if (!web) return `웹 주소가 아님(${url.slice(0, url.indexOf(':') + 1).slice(0, 20)})`
    return deps.canShow(url) ? maskUrl(url) : '등록하지 않은 주소'
  }
  session.setPermissionCheckHandler((_contents, permission) => HARMLESS.has(permission))
  session.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(HARMLESS.has(permission))
  )
  session.on('will-download', (event, item) => {
    event.preventDefault()
    deps.note(`내려받기를 막았습니다: ${shown(item.getURL())}`)
  })
  contents.setWindowOpenHandler(({ url }) => {
    deps.note(`새 창을 막았습니다: ${shown(url)}`)
    return { action: 'deny' }
  })
  watchContents(contents, {
    isPopup: false,
    window: deps.window,
    onNavigated: (url, sameDocument) => deps.onNavigated(url, sameDocument),
    onNotice: (notice) => deps.note(notice),
    onFailed: ({ message }) => {
      if (message.includes('ERR_CERT')) deps.note(BAD_CERTIFICATE)
    },
    onMail: () => deps.note('메일 링크를 열지 않았습니다.'),
    onCrashed: (message) => deps.note(message),
    // 사용자가 이 창을 직접 쓰는 동안에는 사용자에게 묻는다.
    get askLeave() {
      return deps.askLeave()
    }
  })
}
