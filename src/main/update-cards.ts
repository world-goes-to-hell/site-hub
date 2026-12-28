import type { Alerts } from './alerts'

const APP = 'Site.Hub'

export interface UpdateCardsDeps {
  /** updater를 먼저 만들므로 물을 때 읽는다. */
  alerts(): Pick<Alerts<unknown>, 'ask' | 'tell'>
  /** 앱을 다시 시작하기 전에 한 번 더 묻는다. */
  confirmRestart(version: string): Promise<boolean>
}

export interface UpdateCards {
  confirmDownload(version: string): Promise<boolean>
  confirmRestart(version: string): Promise<boolean>
  /** 내려받지 못했다. 카드를 누르면 다시 받는다. */
  downloadFailed(retry: () => void): void
}

/** 하던 일을 막지 않도록, 업데이트는 화면 오른쪽 아래의 알림으로 묻는다. 닫으면 "나중에"다. */
export function createUpdateCards(deps: UpdateCardsDeps): UpdateCards {
  const download = (): void =>
    deps.alerts().tell(APP, '새 버전을 내려받고 있습니다. 끝나면 알려 드립니다.')
  return {
    async confirmDownload(version) {
      const accepted = await deps.alerts().ask(`새 버전 ${version}이 있습니다`, '누르면 내려받습니다. 닫으면 지금 버전을 그대로 씁니다.')
      if (accepted) download()
      return accepted
    },
    async confirmRestart(version) {
      const accepted = await deps.alerts().ask(`새 버전 ${version}을 설치할 수 있습니다`, '누르면 다시 시작할지 묻습니다. 닫으면 나중에 설치합니다.')
      return accepted && deps.confirmRestart(version)
    },
    downloadFailed(retry) {
      void deps
        .alerts()
        .ask('새 버전을 내려받지 못했습니다', '누르면 다시 내려받습니다.')
        .then((accepted) => {
          if (!accepted) return
          download()
          retry()
        })
    }
  }
}
