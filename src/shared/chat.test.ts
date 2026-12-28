import { describe, expect, it } from 'vitest'
import {
  chatLayout,
  chatVisibility,
  isChatSize,
  isChatSpot,
  moveChatButton,
  parseChatMove,
  parseChatResize,
  resizeChat,
  retryDelay,
  type ChatResize
} from './chat'

describe('chatLayout', () => {
  const area = { x: 340, y: 130, width: 1300, height: 900 }

  it('버튼은 사이트 자리의 오른쪽 아래 16px에 놓는다', () => {
    expect(chatLayout(area).button).toEqual({ x: 1568, y: 958, width: 56, height: 56 })
  })

  it('창은 390×720이고 버튼 위에 놓는다', () => {
    expect(chatLayout(area).panel).toEqual({ x: 1234, y: 230, width: 390, height: 720 })
  })

  it('채팅 화면은 창 틀의 머리와 여백 안쪽에 놓는다', () => {
    expect(chatLayout(area).page).toEqual({ x: 1240, y: 274, width: 378, height: 670 })
  })

  it('자리가 작으면 창을 줄인다', () => {
    const { panel, page } = chatLayout({ x: 0, y: 0, width: 300, height: 400 })
    expect(panel).toEqual({ x: 16, y: 16, width: 268, height: 304 })
    expect(page.height).toBe(254)
  })

  it('자리가 없어도 크기는 음수가 아니다', () => {
    const { panel, page } = chatLayout({ x: 0, y: 0, width: 0, height: 0 })
    expect([panel.width, panel.height, page.width, page.height]).toEqual([0, 0, 0, 0])
  })
})

describe('창 크기 조절', () => {
  const area = { x: 340, y: 130, width: 1300, height: 900 }
  const size = { width: 390, height: 720 }
  const move = (change: Partial<ChatResize>): ChatResize => ({
    phase: 'move',
    edge: 'corner',
    dx: 0,
    dy: 0,
    ...change
  })

  it('고른 크기로 놓고 오른쪽 아래는 그대로 둔다', () => {
    const { panel } = chatLayout(area, { width: 600, height: 500 })
    expect(panel).toEqual({ x: 1024, y: 450, width: 600, height: 500 })
  })

  it.each([
    ['왼쪽', 'width', { width: 490, height: 720 }],
    ['위쪽', 'height', { width: 390, height: 770 }],
    ['모서리', 'corner', { width: 490, height: 770 }]
  ] as const)('%s: 끈 방향만 커진다', (_name, edge, expected) => {
    expect(resizeChat(size, move({ edge, dx: -100, dy: -50 }), area)).toEqual(expected)
  })

  it('320×400보다 작게, 앱 창보다 크게 만들지 않는다', () => {
    expect(resizeChat(size, move({ dx: 999, dy: 999 }), area)).toEqual({ width: 320, height: 400 })
    expect(resizeChat(size, move({ dx: -9999, dy: -9999 }), area)).toEqual({
      width: 1268,
      height: 804
    })
  })

  it('앱 창이 최소 크기보다 작으면 고른 크기를 바꾸지 않는다', () => {
    const small = { x: 0, y: 0, width: 300, height: 400 }
    expect(resizeChat(size, move({ dx: -10, dy: -10 }), small)).toEqual(size)
  })

  it('잠시 줄어든 창은 보이는 크기에서 끌고, 끌지 않은 쪽은 고른 크기를 지킨다', () => {
    const short = { ...area, height: 600 }
    expect(resizeChat(size, move({ dx: -10 }), short)).toEqual({ width: 400, height: 720 })
    expect(resizeChat(size, move({ dy: 20 }), short)).toEqual({ width: 390, height: 484 })
  })

  it.each([
    ['더 키우려고 끎', -10],
    ['모서리를 끌다 조금 흔들림', 3]
  ])('잠시 줄어든 높이로 고른 높이를 덮어쓰지 않는다: %s', (_name, dy) => {
    const short = { ...area, height: 600 }
    expect(resizeChat(size, move({ dx: -50, dy }), short)).toEqual({ width: 440, height: 720 })
  })

  it('소수 픽셀은 반올림한다', () => {
    expect(resizeChat(size, move({ dx: -10.4 }), area).width).toBe(400)
  })

  it('저장할 수 있는 크기만 받는다', () => {
    expect(isChatSize(size)).toBe(true)
    const wrong = [null, 'x', {}, { width: 390 }, { width: '390', height: 720 }]
    const outOfRange = [{ width: 319, height: 720 }, { width: 390, height: Infinity }]
    expect([...wrong, ...outOfRange].some(isChatSize)).toBe(false)
  })

  it('화면에서 온 끌기 값을 확인한다', () => {
    expect(parseChatResize(move({ dx: 3 }))).toEqual(move({ dx: 3 }))
    const wrong = [null, {}, { ...move({}), phase: 'x' }, { ...move({}), edge: 'left' }]
    for (const raw of [...wrong, move({ dx: NaN })]) expect(parseChatResize(raw)).toBeNull()
  })
})

describe('버튼 옮기기', () => {
  const area = { x: 340, y: 130, width: 1300, height: 900 }
  const size = { width: 390, height: 720 }
  const corner = { x: 1, y: 1 }

  it('끈 만큼 움직이고 사이트 자리의 여백 안에 머문다', () => {
    const moved = moveChatButton(corner, { dx: -606, dy: -406 }, area)
    expect(moved).toEqual({ x: 0.5, y: 0.5 })
    expect(chatLayout(area, size, moved).button).toMatchObject({ x: 962, y: 552 })
    const far = moveChatButton(corner, { dx: -9999, dy: 9999 }, area)
    expect(chatLayout(area, size, far).button).toMatchObject({ x: 356, y: 958 })
  })

  it('앱 창의 크기가 바뀌어도 가장자리에 둔 버튼은 그 가장자리에 남는다', () => {
    const small = { ...area, width: 700, height: 500 }
    expect(chatLayout(small, size, { x: 0, y: 1 }).button).toMatchObject({ x: 356, y: 558 })
  })

  it('움직일 자리가 없으면 그대로 둔다', () => {
    const none = { x: 0, y: 0, width: 50, height: 50 }
    expect(moveChatButton({ x: 0.3, y: 1 }, { dx: 5, dy: -5 }, none)).toEqual({ x: 0.3, y: 1 })
  })

  it('왼쪽 위의 버튼이면 창을 버튼 아래에 왼쪽을 맞춰 연다', () => {
    const { panel } = chatLayout(area, size, { x: 0, y: 0 })
    expect(panel).toEqual({ x: 356, y: 210, width: 390, height: 720 })
  })

  it('버튼이 가운데 높이라 위아래가 좁으면 옆에 연다', () => {
    const right = chatLayout(area, size, { x: 1, y: 0.5 })
    expect(right.panel).toEqual({ x: 1170, y: 294, width: 390, height: 720 })
    const left = chatLayout(area, size, { x: 0, y: 0.4 })
    expect(left.panel).toEqual({ x: 420, y: 146, width: 390, height: 720 })
  })

  it('어디에 두어도 창이 사이트 자리를 벗어나거나 버튼을 가리지 않는다', () => {
    for (const width of [700, 1000, 1700]) {
      for (const height of [450, 700, 1000]) {
        for (let i = 0; i <= 100; i += 1) {
          const spot = { x: (i % 11) / 10, y: Math.floor(i / 11) / 9 }
          const { button, panel } = chatLayout({ x: 50, y: 90, width, height }, size, spot)
          expect(panel.x).toBeGreaterThanOrEqual(66)
          expect(panel.y).toBeGreaterThanOrEqual(106)
          expect(panel.x + panel.width).toBeLessThanOrEqual(50 + width - 16)
          expect(panel.y + panel.height).toBeLessThanOrEqual(90 + height - 16)
          const apart =
            panel.x + panel.width <= button.x ||
            button.x + 56 <= panel.x ||
            panel.y + panel.height <= button.y ||
            button.y + 56 <= panel.y
          expect(apart).toBe(true)
        }
      }
    }
  })

  it('왼쪽 위에 붙은 창은 오른쪽과 아래로 끌면 커진다', () => {
    const drag: ChatResize = { phase: 'move', edge: 'corner', dx: 100, dy: 50 }
    expect(resizeChat(size, drag, area, { x: 0, y: 0 })).toEqual({ width: 490, height: 770 })
  })

  it('저장할 수 있는 자리와 끌기 값만 받는다', () => {
    expect(isChatSpot({ x: 0, y: 1 })).toBe(true)
    expect([null, {}, { x: 1.1, y: 0 }, { x: 0, y: '1' }, { x: NaN, y: 0 }].some(isChatSpot)).toBe(false)
    expect(parseChatMove({ phase: 'move', dx: 1, dy: 2 })).toEqual({ phase: 'move', dx: 1, dy: 2 })
    for (const raw of [null, {}, { phase: 'x', dx: 1, dy: 2 }, { phase: 'end', dx: NaN, dy: 2 }]) {
      expect(parseChatMove(raw)).toBeNull()
    }
  })
})

describe('chatVisibility', () => {
  const base = { siteId: 'chat', activeSiteId: 'other', overlayOpen: false, open: true }

  it('연 창은 버튼과 함께 보인다', () => {
    expect(chatVisibility(base)).toEqual({ button: true, panel: true })
  })

  it('닫은 창은 버튼만 보인다', () => {
    expect(chatVisibility({ ...base, open: false })).toEqual({ button: true, panel: false })
  })

  it('홈에서도 버튼이 보인다', () => {
    expect(chatVisibility({ ...base, activeSiteId: null }).button).toBe(true)
  })

  it.each([
    ['사용 안 함', { siteId: null }],
    ['채팅 사이트의 탭', { activeSiteId: 'chat' }],
    ['창이나 메뉴가 열림', { overlayOpen: true }]
  ])('%s이면 모두 숨긴다', (_name, change) => {
    expect(chatVisibility({ ...base, ...change })).toEqual({ button: false, panel: false })
  })
})

describe('retryDelay', () => {
  it('30초에서 두 배씩 늘리고 5분을 넘기지 않는다', () => {
    expect([0, 1, 2, 3, 4, 20].map(retryDelay)).toEqual([
      30_000, 60_000, 120_000, 240_000, 300_000, 300_000
    ])
  })
})
