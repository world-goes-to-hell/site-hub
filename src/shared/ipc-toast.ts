// 알림 창과 main 사이의 약속. 다른 preload와 실행 코드를 함께 쓰지 않는다.
import type { AlertPosition } from './alerts'

export interface ToastCard {
  /** 대화방마다 하나다. 새 메시지가 오면 같은 카드의 내용이 바뀐다. */
  readonly id: string
  /** 내용이 바뀔 때마다 달라진다. 지난 내용의 닫기 요청을 가려낸다. */
  readonly stamp: number
  readonly title: string
  /** 여럿이 있는 방에서 보낸 사람. */
  readonly sender: string | null
  readonly body: string
  /** data URL. 없으면 title의 첫 글자를 보인다. */
  readonly icon: string | null
  /** 누르거나 닫을 때까지 둔다. */
  readonly sticky: boolean
}

export interface ToastState {
  /** 오래된 것부터다. */
  readonly cards: readonly ToastCard[]
  /** 0이면 저절로 닫지 않는다. */
  readonly seconds: number
  readonly position: AlertPosition
  readonly sound: boolean
}

/** 알림 창의 window.toast. */
export interface ToastApi {
  ready(): void
  open(id: string): void
  close(id: string, stamp: number): void
  onState(callback: (state: ToastState) => void): void
}

export const TOAST_CHANNEL = {
  ready: 'toast:ready',
  open: 'toast:open',
  close: 'toast:close',
  state: 'toast:state'
} as const

/** 카드의 크기와 간격(px). 알림 창의 크기를 main이 정하므로 toast.css와 맞춘다. */
export const TOAST_SIZE = { width: 340, height: 84, gap: 10, margin: 14 } as const
export const MAX_TOASTS = 3
