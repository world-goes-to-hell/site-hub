import type { AgentBarApi, AgentBarState } from '../../../shared/ipc-agent'
import './agent.css'

declare global {
  interface Window {
    readonly agent: AgentBarApi
  }
}

const find = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!
const toggle = find<HTMLButtonElement>('#toggle')

let state: AgentBarState | null = null

/** 사이트 이름과 주소는 언제나 글자로만 넣는다. */
function render(next: AgentBarState): void {
  state = next
  const { site, env, stopped, blocked } = next
  document.body.classList.toggle('stopped', stopped)
  find('#state').textContent = stopped ? 'AI 조작 중지됨' : 'AI 조작 중'
  find('#site').textContent = site
  find('#env').textContent = env === 'dev' ? '개발' : '운영 · 읽기만'
  find('#env').className = env
  find('#blocked').hidden = blocked === null
  find('#address').textContent = blocked === null ? '' : `등록하지 않은 주소: ${blocked}`
  find('#address').title = blocked ?? ''
  toggle.textContent = stopped ? '다시 허용' : '중지'
}

toggle.addEventListener('click', () => (state?.stopped ? window.agent.resume() : window.agent.stop()))
find('#allow').addEventListener('click', () => {
  if (state?.blocked) window.agent.allow(state.blocked)
})
window.agent.onState(render)
window.agent.ready()
