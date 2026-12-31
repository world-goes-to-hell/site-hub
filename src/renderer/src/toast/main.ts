import type { ToastApi, ToastCard, ToastState } from '../../../shared/ipc-toast'
import './toast.css'

declare global {
  interface Window {
    readonly toast: ToastApi
  }
}

const LEAVE_MS = 140
const list = document.querySelector<HTMLUListElement>('#cards')!
const template = document.querySelector<HTMLTemplateElement>('#card')!

interface Shown {
  readonly card: ToastCard
  readonly item: HTMLLIElement
}

let shown: readonly Shown[] = []
let timers: readonly number[] = []
let seconds = 0

/** 사이트가 보낸 글자는 언제나 글자로만 넣는다. */
function fill(item: HTMLLIElement, { title, sender, body, icon, sticky }: ToastCard): void {
  const find = (selector: string): HTMLElement => item.querySelector<HTMLElement>(selector)!
  find('strong').textContent = title
  find('.body').textContent = sender ? `${sender}: ${body}` : body
  // 앱이 묻는 카드는 문장의 첫 글자 대신 앱 이름의 첫 글자를 보인다.
  const initial = sticky ? 'S' : [...title][0]
  const face = find('.face')
  if (!icon) return face.replaceChildren(initial)
  const image = new Image()
  image.alt = ''
  // 사진을 누른 채 조금 움직이면 끌기가 시작돼 누르기가 취소된다.
  image.draggable = false
  image.onerror = () => face.replaceChildren(initial)
  image.src = icon
  face.replaceChildren(image)
}

function leave({ card, item }: Shown): void {
  item.classList.add('leaving')
  setTimeout(() => window.toast.close(card.id, card.stamp), LEAVE_MS)
}

function create({ id }: ToastCard): HTMLLIElement {
  const item = (template.content.cloneNode(true) as DocumentFragment).querySelector('li')!
  item.querySelector('.open')!.addEventListener('click', () => window.toast.open(id))
  item.querySelector('.close')!.addEventListener('click', () => {
    const current = shown.find((each) => each.card.id === id)
    if (current) leave(current)
  })
  return item
}

/** 마우스를 올려 둔 동안에는 닫지 않고, 벗어나면 처음부터 다시 센다. */
function count(): void {
  timers.forEach((timer) => clearTimeout(timer))
  const isReading = list.querySelector('li:hover') !== null
  timers =
    seconds === 0 || isReading
      ? []
      : shown.filter(({ card }) => !card.sticky).map((each) => window.setTimeout(() => leave(each), seconds * 1000))
}

/** 음 두 개를 짧게 울린다. */
function ring(): void {
  const audio = new AudioContext()
  const tones = [880, 1174.7]
  tones.forEach((frequency, index) => {
    const at = audio.currentTime + index * 0.11
    const tone = new OscillatorNode(audio, { type: 'sine', frequency })
    const volume = new GainNode(audio, { gain: 0 })
    volume.gain.setValueAtTime(0, at)
    volume.gain.linearRampToValueAtTime(0.14, at + 0.012)
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.32)
    tone.connect(volume).connect(audio.destination)
    tone.start(at)
    tone.stop(at + 0.34)
    if (index === tones.length - 1) tone.onended = () => void audio.close()
  })
}

function show(state: ToastState): void {
  seconds = state.seconds
  document.body.dataset['position'] = state.position
  shown = state.cards.map((card) => {
    const before = shown.find((each) => each.card.id === card.id)
    if (before?.card.stamp === card.stamp) return before
    const item = before?.item ?? create(card)
    item.classList.remove('leaving')
    fill(item, card)
    return { card, item }
  })
  const items = shown.map(({ item }) => item)
  for (const old of [...list.children]) if (!items.includes(old as HTMLLIElement)) old.remove()
  // 이미 붙은 카드를 다시 붙이면 나타나는 움직임이 되풀이되므로, 자리가 다를 때만 옮긴다.
  items.forEach((item, index) => {
    if (list.children[index] !== item) list.insertBefore(item, list.children[index] ?? null)
  })
  count()
  if (state.sound) ring()
}

list.addEventListener('mouseover', count)
list.addEventListener('mouseout', () => setTimeout(count, 0))
window.toast.onState(show)
window.toast.ready()
