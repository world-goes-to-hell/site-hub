import { BrowserWindow, dialog, type WebContents } from 'electron'
import type { CertificateQuestion, MediaKind, MediaQuestion } from './views/session-setup'

const TITLE = 'Site.Hub'
const MEDIA_NAMES: Readonly<Record<MediaKind, string>> = { video: '카메라', audio: '마이크' }

interface Question {
  readonly message: string
  readonly detail: string
  readonly refuse: string
  readonly accept: string
}

/** 기본 선택과 Esc는 항상 거부다. */
function toOptions({ message, detail, refuse, accept }: Question) {
  return {
    type: 'warning' as const,
    title: TITLE,
    message,
    detail,
    buttons: [refuse, accept],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }
}

export const confirmDownload = (version: string, window: BrowserWindow): Promise<boolean> =>
  askUpdate(window, {
    message: `새 버전 ${version}이 있습니다. 지금 내려받을까요?`,
    detail:
      '"나중에"를 고르면 지금 버전을 그대로 씁니다. 설정의 "앱 정보"에서 언제든 받을 수 있습니다.',
    refuse: '나중에',
    accept: '내려받기'
  })

export const confirmRestart = (version: string, window: BrowserWindow): Promise<boolean> =>
  askUpdate(window, {
    message: `새 버전 ${version}을 내려받았습니다. 지금 다시 시작해 설치할까요?`,
    detail: '"나중에"를 고르면 설치하지 않습니다. 설정의 "앱 정보"에서 언제든 설치할 수 있습니다.',
    refuse: '나중에',
    accept: '다시 시작해 설치'
  })

/** 입력하던 중에 Enter를 눌러도 시작하지 않도록 기본 선택과 Esc는 "나중에"다. */
async function askUpdate(window: BrowserWindow, question: Question): Promise<boolean> {
  if (window.isDestroyed()) return false
  // 트레이에 숨겨 둔 동안에는 묻지 않고, 창을 다시 열 때 묻는다.
  if (!window.isVisible()) await new Promise<void>((resolve) => window.once('show', () => resolve()))
  const options = { ...toOptions(question), type: 'info' as const }
  const { response } = await dialog.showMessageBox(window, options)
  return response === 1
}

/** 팝업이 물은 것은 팝업 위에, 탭이 물은 것은 앱 창 위에 띄운다. */
async function ask(contents: WebContents, main: BrowserWindow, question: Question): Promise<boolean> {
  const popup = contents.isDestroyed() ? null : BrowserWindow.fromWebContents(contents)
  const parent = popup ?? main
  if (parent.isDestroyed()) return false
  if (!parent.isVisible()) parent.show()
  const { response } = await dialog.showMessageBox(parent, toOptions(question))
  return response === 1
}

/** 사이트가 beforeunload로 이동을 막았을 때 묻는다. 답을 바로 돌려줘야 하므로 동기 창을 쓴다. */
export function confirmLeave(window: BrowserWindow): boolean {
  if (window.isDestroyed()) return false
  // 최소화한 창에 딸린 확인 창은 보이지 않아, 작업 표시줄에서 닫으면 앱이 멈춘 것처럼 보인다.
  if (window.isMinimized()) window.restore()
  if (!window.isVisible()) window.show()
  const question: Question = {
    message: '이 화면을 나갈까요?',
    detail: '저장하지 않은 내용이 사라질 수 있습니다.',
    refuse: '머무르기',
    accept: '나가기'
  }
  return dialog.showMessageBoxSync(window, toOptions(question)) === 1
}

export function confirmMedia(
  { site, origin, kinds }: MediaQuestion,
  contents: WebContents,
  main: BrowserWindow
): Promise<boolean> {
  const devices = kinds.map((kind) => MEDIA_NAMES[kind]).join('와 ') || '카메라나 마이크'
  return ask(contents, main, {
    message: `'${site.name}' 사이트에 ${devices} 사용을 허용할까요?`,
    detail: `요청한 주소: ${origin}`,
    refuse: '거부',
    accept: '허용'
  })
}

export function confirmCertificate(
  { site, url, fingerprint, error }: CertificateQuestion,
  contents: WebContents,
  main: BrowserWindow
): Promise<boolean> {
  return ask(contents, main, {
    message: `'${site.name}' 사이트의 인증서를 믿을 수 없습니다. 그래도 열까요?`,
    detail: [
      `주소: ${url}`,
      `인증서 지문: ${fingerprint}`,
      `오류: ${error}`,
      '',
      '다른 서버가 이 사이트인 것처럼 속이고 있을 수 있습니다. 허용하면 앱을 끌 때까지 이 인증서를 다시 묻지 않습니다.'
    ].join('\n'),
    refuse: '취소',
    accept: '이번 실행 동안 허용'
  })
}
