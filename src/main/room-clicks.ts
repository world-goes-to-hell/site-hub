/** 이보다 오래 기다린 클릭은 버린다. 한참 뒤에 새로고침했을 때 화면이 갑자기 옮겨 가지 않게 한다. */
const WAIT_MS = 60_000

export interface RoomClicksDeps<Contents> {
  send(contents: Contents, room: string, messageId: string): void
  now(): number
}

/** 누른 알림을 페이지에 넘긴다. 받을 준비가 안 된 페이지에는 준비된 뒤에 넘긴다. */
export interface RoomClicks<Contents> {
  /** 페이지가 onNotificationClick을 불렀다. 처음이면 true다. */
  ready(contents: Contents): boolean
  /** 페이지가 다른 문서로 바뀌어 등록이 사라졌다. */
  left(contents: Contents): void
  isReady(contents: Contents): boolean
  deliver(contents: Contents, room: string, messageId: string): void
}

interface Waiting {
  readonly room: string
  readonly messageId: string
  readonly at: number
}

export function createRoomClicks<Contents extends object>({
  send,
  now
}: RoomClicksDeps<Contents>): RoomClicks<Contents> {
  const listening = new WeakSet<Contents>()
  const waiting = new WeakMap<Contents, Waiting>()

  return {
    ready(contents) {
      const isFirst = !listening.has(contents)
      listening.add(contents)
      const click = waiting.get(contents)
      waiting.delete(contents)
      if (click && now() - click.at <= WAIT_MS) send(contents, click.room, click.messageId)
      return isFirst
    },
    left: (contents) => void listening.delete(contents),
    isReady: (contents) => listening.has(contents),
    deliver(contents, room, messageId) {
      if (listening.has(contents)) send(contents, room, messageId)
      else waiting.set(contents, { room, messageId, at: now() })
    }
  }
}
