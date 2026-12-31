import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_ALERTS, type AlertSettings } from '../shared/alerts'
import type { ToastState } from '../shared/ipc-toast'
import type { Site } from '../shared/types'
import { createAlerts, parseAlert, type Alerts } from './alerts'

const ORIGIN = 'https://chat.example.com'
const site = { id: 'chat', url: `${ORIGIN}/home`, notify: true } as Site
const message = {
  id: 'm1',
  room: 'r1',
  title: '개발팀',
  sender: '가나다',
  body: '회의  자료\n확인',
  isRoomOpen: false
}

let settings: AlertSettings
let sites: Readonly<Record<string, Site>>
let watching: string | null
let alerts: Alerts<string>
const open = vi.fn()
const show = vi.fn<(state: ToastState) => void>()

const from = (contents = 'dock', origin = ORIGIN, isMainFrame = true) => ({
  contents,
  origin,
  isMainFrame
})
const cards = () => show.mock.lastCall?.[0].cards ?? []

beforeEach(() => {
  vi.resetAllMocks()
  settings = DEFAULT_ALERTS
  sites = { dock: site, tab: site }
  watching = null
  alerts = createAlerts<string>({
    settings: () => settings,
    siteOf: (contents) => sites[contents] ?? null,
    isWatching: (contents) => contents === watching,
    open,
    show
  })
})

it('자리를 바꾸면 떠 있는 알림을 소리 없이 옮기고, 없으면 아무것도 띄우지 않는다', () => {
  alerts.refresh()
  expect(show).not.toHaveBeenCalled()
  void alerts.ask('새 버전', '누르면 내려받습니다.')
  settings = { ...settings, position: 'top-left' }
  alerts.refresh()
  expect(show.mock.lastCall?.[0]).toMatchObject({ position: 'top-left', sound: false, cards: [{ title: '새 버전' }] })
})

describe('parseAlert', () => {
  it('공백을 정리하고 긴 글을 자른다', () => {
    const parsed = parseAlert({ ...message, body: `${message.body}${'가'.repeat(500)}` })
    expect(parsed?.body).toMatch(/^회의 자료 확인가/)
    expect(parsed?.body).toHaveLength(300)
  })

  it.each([null, 'x', {}, { ...message, id: '' }, { ...message, room: 1 }, { ...message, title: ' ' }])(
    '필요한 값이 없으면 받지 않는다: %j',
    (raw) => expect(parseAlert(raw)).toBeNull()
  )

  it('형식이 다른 그림은 그림만 버린다', () => {
    const icon = 'data:image/png;base64,AAAA'
    expect(parseAlert({ ...message, icon })?.icon).toBe(icon)
    for (const wrong of ['https://x.example.com/a.png', 'data:image/svg+xml;base64,AAAA', `${icon}${'A'.repeat(90_000)}`]) {
      expect(parseAlert({ ...message, icon: wrong })).toMatchObject({ id: 'm1', icon: null })
    }
  })
})

describe('createAlerts', () => {
  it('새 메시지를 띄우고, 누르면 카드를 내리고 그 방을 연다', () => {
    alerts.receive(from(), message)
    expect(cards()).toMatchObject([{ title: '개발팀', sender: '가나다', body: '회의 자료 확인' }])
    alerts.opened(cards()[0].id)
    expect(cards()).toEqual([])
    expect(open).toHaveBeenCalledExactlyOnceWith({
      siteId: 'chat',
      room: 'r1',
      messageId: 'm1',
      contents: 'dock'
    })
  })

  it.each([
    ['다른 origin', from('dock', 'https://evil.example.com')],
    ['안쪽 frame', from('dock', ORIGIN, false)],
    ['모르는 화면', from('unknown')]
  ])('%s의 요청은 받지 않는다', (_name, source) => {
    alerts.receive(source, message)
    expect(show).not.toHaveBeenCalled()
  })

  it('알림 받기를 끈 사이트나 알림을 끈 동안에는 띄우지 않는다', () => {
    sites = { dock: { ...site, notify: false } }
    alerts.receive(from(), message)
    sites = { dock: site }
    settings = { ...DEFAULT_ALERTS, enabled: false }
    alerts.receive(from(), message)
    expect(show).not.toHaveBeenCalled()
  })

  it('내용을 가리면 보낸 사람만 넘긴다', () => {
    settings = { ...DEFAULT_ALERTS, showBody: false }
    alerts.receive(from(), message)
    expect(cards()).toMatchObject([{ title: '개발팀', body: '새 메시지가 도착했습니다.' }])
  })

  it('같은 메시지는 한 번만 띄우고, 같은 방은 카드 하나에 최근 내용을 보인다', () => {
    alerts.receive(from('dock'), message)
    alerts.receive(from('tab'), message)
    expect(show).toHaveBeenCalledOnce()
    const { id, stamp } = cards()[0]
    alerts.receive(from(), { ...message, id: 'm2', body: '다음' })
    expect(cards()).toMatchObject([{ id, body: '다음' }])
    // 지난 내용의 시간이 다 됐다는 요청은 새 내용을 내리지 않는다.
    alerts.closed(id, stamp)
    expect(cards()).toHaveLength(1)
    alerts.closed(id, cards()[0].stamp)
    expect(cards()).toEqual([])
  })

  it('세 장까지만 쌓고 오래된 것부터 내린다', () => {
    for (const n of [1, 2, 3, 4]) alerts.receive(from(), { ...message, id: `m${n}`, room: `r${n}`, title: `방${n}` })
    expect(cards().map(({ title }) => title)).toEqual(['방2', '방3', '방4'])
  })

  it('보고 있는 방은 띄우지 않고, 다른 화면이 먼저 띄운 것도 내린다', () => {
    watching = 'tab'
    alerts.receive(from('dock'), message)
    expect(cards()).toHaveLength(1)
    alerts.receive(from('tab'), { ...message, isRoomOpen: true })
    expect(cards()).toEqual([])
    alerts.receive(from('tab'), { ...message, id: 'm2', isRoomOpen: false })
    expect(cards()).toHaveLength(1)
  })

  it('방이 열려 있어도 화면을 보고 있지 않으면 띄운다', () => {
    alerts.receive(from(), { ...message, isRoomOpen: true })
    expect(cards()).toHaveLength(1)
  })

  it('다른 곳에서 읽으면 내린다', () => {
    alerts.receive(from(), message)
    alerts.dismiss(from('dock', 'https://evil.example.com'), 'r1')
    alerts.dismiss(from(), 'r2')
    expect(cards()).toHaveLength(1)
    alerts.dismiss(from('tab'), 'r1')
    expect(cards()).toEqual([])
  })

  it('앱의 물음은 메시지가 쌓여도 남고, 누르거나 닫은 것이 답이 된다', async () => {
    const first = alerts.ask('새 버전', '받을까요')
    for (const n of [1, 2, 3, 4]) alerts.receive(from(), { ...message, id: `m${n}`, room: `r${n}`, title: `방${n}` })
    expect(cards().map(({ title }) => title)).toEqual(['새 버전', '방3', '방4'])
    expect(cards().map(({ sticky }) => sticky)).toEqual([true, false, false])
    const second = alerts.ask('더 새 버전', '받을까요')
    await expect(first).resolves.toBe(false)
    alerts.opened(cards().find(({ sticky }) => sticky)?.id)
    await expect(second).resolves.toBe(true)
    expect(open).not.toHaveBeenCalled()
    const third = alerts.ask('또', '받을까요')
    const { id, stamp } = cards().find(({ sticky }) => sticky)!
    alerts.closed(id, stamp)
    await expect(third).resolves.toBe(false)
    expect(cards()).toHaveLength(2)
  })

  it('앱의 안내는 알림을 꺼도 보이고, 누르면 앱을 연다', () => {
    settings = { ...DEFAULT_ALERTS, enabled: false, sound: false }
    alerts.tell('Site.Hub', '안내')
    expect(show.mock.lastCall?.[0]).toMatchObject({ sound: false, cards: [{ title: 'Site.Hub' }] })
    alerts.opened('app')
    expect(open).toHaveBeenCalledExactlyOnceWith(null)
  })
})
