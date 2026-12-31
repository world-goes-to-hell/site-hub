import type { AlertSettings } from '../shared/alerts'
import { MAX_TOASTS, type ToastCard, type ToastState } from '../shared/ipc-toast'
import type { Site } from '../shared/types'
import { parseWebUrl } from '../shared/url-match'
import { isRecord } from './store/list-file'

/** 페이지가 넘긴 새 메시지. */
export interface AlertMessage {
  readonly id: string
  readonly room: string
  readonly title: string
  readonly sender: string | null
  readonly body: string
  readonly icon: string | null
  /** 보낸 페이지에 지금 그 방이 열려 있다. */
  readonly isRoomOpen: boolean
}

const MAX_ID = 200
const MAX_NAME = 80
const MAX_BODY = 300
/** 64KB 그림을 base64로 적은 길이에 머리말을 더한 값. */
const MAX_ICON = 88_000
const ICON = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/
/** 기억하는 메시지 id의 수. */
const MAX_SEEN = 500
const ASK_ID = 'ask'
const HIDDEN_BODY = '새 메시지가 도착했습니다.'

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value.length <= MAX_ID

const line = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.slice(0, max * 4).replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** 사이트가 보낸 값이라 믿지 않는다. 그림이 잘못됐으면 그림만 버린다. */
export function parseAlert(raw: unknown): AlertMessage | null {
  if (!isRecord(raw)) return null
  const { id, room, icon } = raw
  const title = line(raw['title'], MAX_NAME)
  if (!isId(id) || !isId(room) || title === '') return null
  const isIcon = typeof icon === 'string' && icon.length <= MAX_ICON && ICON.test(icon)
  return {
    id,
    room,
    title,
    sender: line(raw['sender'], MAX_NAME) || null,
    body: line(raw['body'], MAX_BODY),
    icon: isIcon ? icon : null,
    isRoomOpen: raw['isRoomOpen'] === true
  }
}

/** 메시지를 보낸 화면. */
export interface AlertSource<Contents> {
  readonly contents: Contents
  readonly origin: string
  readonly isMainFrame: boolean
}

/** 알림을 누르면 열 곳. */
export interface AlertTarget<Contents> {
  readonly siteId: string
  readonly room: string
  readonly messageId: string
  readonly contents: Contents
}

export interface AlertsDeps<Contents> {
  settings(): AlertSettings
  siteOf(contents: Contents): Site | null
  /** 사용자가 지금 이 화면을 보고 있다. */
  isWatching(contents: Contents): boolean
  /** target이 null이면 앱이 스스로 띄운 알림이다. */
  open(target: AlertTarget<Contents> | null): void
  show(state: ToastState): void
}

export interface Alerts<Contents> {
  receive(source: AlertSource<Contents>, raw: unknown): void
  /** 등록한 사이트의 최상위 화면이고 알림을 허용했다. */
  isTrusted(source: AlertSource<Contents>): boolean
  /** 다른 곳에서 읽은 방의 알림을 내린다. */
  dismiss(source: AlertSource<Contents>, room: unknown): void
  /** 앱이 알릴 것. 알림을 꺼 두어도 보인다. */
  tell(title: string, body: string): void
  /** 누르면 true, 닫으면 false다. 답할 때까지 남고, 새로 물으면 앞의 물음은 닫은 것으로 본다. */
  ask(title: string, body: string): Promise<boolean>
  /** 바뀐 설정을 떠 있는 알림에 적용한다. */
  refresh(): void
  opened(id: unknown): void
  closed(id: unknown, stamp: unknown): void
}

interface Entry<Contents> {
  readonly card: ToastCard
  readonly target: AlertTarget<Contents> | null
  /** 앱이 물은 카드의 답. */
  readonly answer?: (accepted: boolean) => void
}

/** 내용은 메모리에만 두고, 카드가 사라지면 함께 버린다. */
export function createAlerts<Contents>(deps: AlertsDeps<Contents>): Alerts<Contents> {
  let entries: readonly Entry<Contents>[] = []
  let seen: readonly string[] = []
  let stamp = 0

  const show = (sound: boolean): void => {
    const { seconds, position } = deps.settings()
    deps.show({ cards: entries.map(({ card }) => card), seconds, position, sound })
  }
  const update = (next: readonly Entry<Contents>[], sound = false): void => {
    if (next === entries) return
    entries = next
    show(sound)
  }
  const without = (id: string): readonly Entry<Contents>[] =>
    entries.some(({ card }) => card.id === id)
      ? entries.filter(({ card }) => card.id !== id)
      : entries
  const add = (
    card: Omit<ToastCard, 'stamp'>,
    target: AlertTarget<Contents> | null,
    answer?: Entry<Contents>['answer']
  ): void => {
    stamp += 1
    const next = [...without(card.id), { card: { ...card, stamp }, target, answer }]
    // 답을 기다리는 카드는 메시지가 쌓여도 밀려나지 않는다.
    const oldest = next.length > MAX_TOASTS ? next.find((each) => !each.card.sticky) : undefined
    update(next.filter((each) => each !== oldest), deps.settings().sound)
  }
  /** 등록한 사이트의 최상위 화면이고 알림을 허용했을 때만 그 사이트를 돌려준다. */
  const trusted = ({ contents, origin, isMainFrame }: AlertSource<Contents>): Site | null => {
    const site = isMainFrame ? deps.siteOf(contents) : null
    return site?.notify && parseWebUrl(site.url)?.origin === origin ? site : null
  }
  const cardId = (siteId: string, room: string): string => JSON.stringify([siteId, room])

  return {
    isTrusted: (source) => trusted(source) !== null,
    receive(source, raw) {
      const site = trusted(source)
      const message = site && parseAlert(raw)
      if (!message) return
      const id = cardId(site.id, message.room)
      const key = JSON.stringify([site.id, message.id])
      const isNew = !seen.includes(key)
      if (isNew) seen = [...seen, key].slice(-MAX_SEEN)
      // 같은 사이트를 탭과 빠른 채팅에 함께 열어 두면, 보고 있지 않은 쪽이 먼저 알릴 수 있다.
      if (message.isRoomOpen && deps.isWatching(source.contents)) return update(without(id))
      const { enabled, showBody } = deps.settings()
      if (!isNew || !enabled) return
      const { title, sender, icon, room } = message
      const body = showBody ? message.body : HIDDEN_BODY
      const target = { siteId: site.id, room, messageId: message.id, contents: source.contents }
      add({ id, title, sender, body, icon, sticky: false }, target)
    },
    dismiss(source, room) {
      const site = trusted(source)
      if (site && isId(room)) update(without(cardId(site.id, room)))
    },
    tell(title, body) {
      add({ id: 'app', title, sender: null, body, icon: null, sticky: false }, null)
    },
    ask(title, body) {
      entries.find(({ card }) => card.id === ASK_ID)?.answer?.(false)
      return new Promise((answer) => {
        add({ id: ASK_ID, title, sender: null, body, icon: null, sticky: true }, null, answer)
      })
    },
    refresh() {
      if (entries.length > 0) show(false)
    },
    opened(id) {
      const entry = entries.find(({ card }) => card.id === id)
      if (!entry) return
      update(without(entry.card.id))
      if (entry.answer) entry.answer(true)
      else deps.open(entry.target)
    },
    closed(id, closedStamp) {
      const entry = entries.find(({ card }) => card.id === id && card.stamp === closedStamp)
      if (!entry) return
      update(without(entry.card.id))
      entry.answer?.(false)
    }
  }
}
