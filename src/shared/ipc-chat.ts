// 빠른 채팅의 버튼·창 틀 화면과 main 사이의 약속. 다른 preload와 실행 코드를 함께 쓰지 않는다.

import type { ChatAnchor, ChatMove, ChatResize } from './chat'
import type { ContentBounds } from './ipc-shell'
import type { SwirlKind } from './swirl'

export interface ChatState {
  /** 고른 사이트 이름. */
  readonly title: string
  readonly open: boolean
  readonly unread: number
  /** 채팅 화면을 열지 못한 이유. */
  readonly error: string | null
  readonly anchor: ChatAnchor
}

/** 소용돌이로 그릴 창. 자리는 소용돌이 화면의 왼쪽 위에서 잰다. */
export interface ChatSwirl {
  readonly id: number
  readonly kind: SwirlKind
  readonly title: string
  readonly area: { readonly width: number; readonly height: number }
  readonly panel: ContentBounds
  readonly page: ContentBounds
  readonly button: ContentBounds
  /** 창 틀과 채팅 화면을 찍은 JPEG. */
  readonly frameShot: Uint8Array<ArrayBuffer> | null
  readonly pageShot: Uint8Array<ArrayBuffer> | null
}

/** 버튼·창 틀·소용돌이 화면의 window.chat. */
export interface ChatApi {
  /** 상태를 받을 준비가 됐다. */
  ready(): void
  toggle(): void
  openInTab(): void
  /** 버튼을 끌어 자리를 옮긴다. */
  move(move: ChatMove): void
  /** 테두리를 끌어 창 크기를 바꾼다. */
  resize(move: ChatResize): void
  /** 처음 크기로 되돌린다. */
  resetSize(): void
  onState(callback: (state: ChatState) => void): void
  onSwirl(callback: (swirl: ChatSwirl) => void): void
  /** 소용돌이의 한 단계를 다 그렸다. */
  swirled(id: number): void
}

export const CHAT_CHANNEL = {
  ready: 'chat:ready',
  toggle: 'chat:toggle',
  openInTab: 'chat:open-in-tab',
  move: 'chat:move',
  resize: 'chat:resize',
  resetSize: 'chat:reset-size',
  state: 'chat:state',
  swirl: 'chat:swirl',
  swirled: 'chat:swirled'
} as const
