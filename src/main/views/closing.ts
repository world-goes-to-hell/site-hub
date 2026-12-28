import type { WebContents } from 'electron'

/** 답이 없으면 강제로 닫는다. 멈춘 화면 때문에 앱을 끝내지 못하면 안 된다. */
const ANSWER_TIMEOUT_MS = 5000

export interface CloseSteps {
  /** 페이지의 beforeunload를 거쳐 닫는다. */
  close(): void
  force(): void
}

/**
 * 나가도 되는지 페이지에 물으며 닫는다. 확인 창은 watchContents의 will-prevent-unload 처리가 띄운다.
 * 닫혔으면 true, 사용자가 머무르기를 골랐으면 false다.
 */
export function askToClose(contents: WebContents, { close, force }: CloseSteps): Promise<boolean> {
  if (contents.isDestroyed()) return Promise.resolve(true)
  return new Promise((resolve) => {
    const finish = (closed: boolean): void => {
      clearTimeout(timer)
      contents.removeListener('will-prevent-unload', onPrevented)
      contents.removeListener('destroyed', onDestroyed)
      resolve(closed)
    }
    // 먼저 건 처리가 답을 받은 뒤에 불린다. preventDefault가 '나가기'다.
    const onPrevented = (event: { readonly defaultPrevented: boolean }): void => {
      if (!event.defaultPrevented) finish(false)
    }
    const onDestroyed = (): void => finish(true)
    const timer = setTimeout(() => {
      force()
      finish(true)
    }, ANSWER_TIMEOUT_MS)
    contents.on('will-prevent-unload', onPrevented)
    contents.on('destroyed', onDestroyed)
    close()
  })
}
