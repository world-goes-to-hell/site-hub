import type { ContentBounds } from '../../shared/ipc-shell'
import { EASE_OUT_CSS, EXIT_MS, SLIDE_MS, slides } from '../../shared/motion'

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** 자리가 밀렸으면 있던 곳에서 새 자리로 미끄러진다. 사이트 화면과 같은 시간과 속도로 움직인다. */
export function slideInto(element: HTMLElement, from: ContentBounds, to: ContentBounds): void {
  if (reduced.matches || !slides(from, to)) return
  const start = `translate(${from.x - to.x}px, ${from.y - to.y}px)`
  element.animate([{ transform: start }, { transform: 'none' }], {
    duration: SLIDE_MS,
    easing: EASE_OUT_CSS
  })
}

/**
 * 닫히는 창이나 메뉴의 사본을 잠깐 남겨 옅어지게 한다. 화면에서 떼기 전에 부른다.
 * 사본은 누르거나 읽을 수 없고, 원래 창은 바로 닫혀 동작을 늦추지 않는다.
 */
export function fadeAway(node: HTMLElement, withScrim: boolean): void {
  // 아직 나타나지 않았으면 사라질 것도 없다.
  if (Number(getComputedStyle(node).opacity) === 0) return
  const { left, top, width, height } = node.getBoundingClientRect()
  const copy = node.cloneNode(true) as HTMLElement
  for (const element of [copy, ...copy.querySelectorAll('[id]')]) element.removeAttribute('id')
  Object.assign(copy.style, {
    position: 'fixed',
    inset: 'auto',
    margin: '0',
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`
  })
  const layer = document.createElement('div')
  layer.className = withScrim ? 'exit-layer exit-scrim' : 'exit-layer'
  layer.inert = true
  layer.ariaHidden = 'true'
  layer.append(copy)
  document.body.append(layer)
  // 사본은 스크롤 위치를 잃는다. 화면에 붙인 뒤에야 되돌릴 수 있다.
  const copies = copy.querySelectorAll('*')
  node.querySelectorAll('*').forEach(({ scrollTop }, index) => {
    if (scrollTop > 0) copies[index].scrollTop = scrollTop
  })
  layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: EXIT_MS, fill: 'forwards' })
  setTimeout(() => layer.remove(), EXIT_MS)
}
