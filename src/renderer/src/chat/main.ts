import type { ChatMove, ChatResize } from '../../../shared/chat'
import type { ChatApi, ChatState } from '../../../shared/ipc-chat'
import { createSwirl } from './swirl'
import './chat.css'

declare global {
  interface Window {
    readonly chat: ChatApi
  }
}

/** 한 페이지를 버튼과 창 틀, 소용돌이가 함께 쓴다. 주소의 part로 어느 쪽인지 정한다. */
const asked = new URLSearchParams(location.search).get('part')
const part = asked === 'frame' || asked === 'swirl' ? asked : 'fab'

const find = <T extends HTMLElement = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector)
  if (!element) throw new Error(`화면 요소가 없습니다: ${selector}`)
  return element
}

function showButton({ title, open, unread, error }: ChatState): void {
  const button = find('#fab')
  button.classList.toggle('open', open)
  const label = open ? `${title} 닫기` : `${title} 열기`
  const detail = error ? '연결 안 됨' : unread > 0 ? `안 읽은 메시지 ${unread}개` : ''
  button.setAttribute('aria-label', detail ? `${label}, ${detail}` : label)
  button.title = `${label}\n끌어서 옮길 수 있습니다.`
  const badge = find('.badge')
  badge.hidden = open || (unread === 0 && !error)
  badge.classList.toggle('failed', error !== null)
  badge.textContent = error ? '!' : unread > 99 ? '99+' : String(unread)
}

function showFrame({ title, error, anchor }: ChatState): void {
  const frame = find('#frame')
  frame.dataset['x'] = anchor.x
  frame.dataset['y'] = anchor.y
  find('header strong').textContent = title
  find('[role=alert]').textContent = error ? `${error} 닫았다가 다시 열면 다시 시도합니다.` : ''
}

/** 화면이 함께 움직이므로 움직인 거리는 화면 좌표로 잰다. slack만큼 움직이기 전에는 알리지 않는다. */
function bindDrag(element: HTMLElement, slack: number, send: (move: ChatMove) => void): void {
  let from: { readonly x: number; readonly y: number } | null = null
  let started = false
  let last = { dx: 0, dy: 0 }
  const start = (): void => {
    started = true
    send({ phase: 'start', dx: 0, dy: 0 })
  }

  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    element.setPointerCapture(event.pointerId)
    from = { x: event.screenX, y: event.screenY }
    last = { dx: 0, dy: 0 }
    started = false
    if (slack === 0) start()
  })
  const finish = (): void => {
    if (!from) return
    from = null
    if (started) send({ phase: 'end', ...last })
  }
  element.addEventListener('pointermove', (event) => {
    if (!from) return
    // 창이 숨은 사이에 버튼을 놓으면 알림이 오지 않을 수 있다.
    if ((event.buttons & 1) === 0) return finish()
    last = { dx: event.screenX - from.x, dy: event.screenY - from.y }
    if (!started && Math.hypot(last.dx, last.dy) < slack) return
    if (!started) start()
    send({ phase: 'move', ...last })
  })
  // 버튼을 놓을 때도, 끌기가 중간에 끊길 때도 온다.
  element.addEventListener('lostpointercapture', finish)
}

function bindEdge(element: HTMLElement): void {
  const edge = element.dataset['edge'] as ChatResize['edge']
  bindDrag(element, 0, (move) => window.chat.resize({ ...move, edge }))
  element.addEventListener('dblclick', () => window.chat.resetSize())
}

/** 손떨림은 누른 것으로 본다. */
const CLICK_SLACK = 5

/** 누르면 창을 여닫고, 끌면 자리를 옮긴다. */
function bindButton(button: HTMLElement): void {
  let dragged = false
  button.addEventListener('pointerdown', () => {
    dragged = false
  })
  bindDrag(button, CLICK_SLACK, (move) => {
    dragged = true
    button.classList.toggle('moving', move.phase !== 'end')
    window.chat.move(move)
  })
  // 끌고 놓아도 click이 온다. 키보드로 누른 것(detail 0)은 끌기와 상관없다.
  button.addEventListener('click', (event) => {
    if (!dragged || event.detail === 0) window.chat.toggle()
  })
}

document.querySelectorAll<HTMLElement>('.edge').forEach(bindEdge)
bindButton(find('#fab'))
document.body.className = part
find(`#${part}`).hidden = false
find('#close').addEventListener('click', () => window.chat.toggle())
find('#tab').addEventListener('click', () => window.chat.openInTab())
if (part === 'swirl') {
  const play = createSwirl(find<HTMLCanvasElement>('#swirl'), (id) => window.chat.swirled(id))
  // 그리지 못해도 main이 정한 시간 뒤에 실제 창을 보인다.
  window.chat.onSwirl((swirl) => void play(swirl).catch(() => undefined))
} else {
  window.chat.onState(part === 'frame' ? showFrame : showButton)
}
window.chat.ready()
