// AI 창의 띠와 main 사이의 약속. 다른 preload와 실행 코드를 함께 쓰지 않는다.

export interface AgentBarState {
  readonly site: string
  readonly env: 'dev' | 'prod'
  readonly stopped: boolean
  /** 등록하지 않아 막은 주소(origin과 첫 경로). 사용자가 허용할 수 있을 때만 있다. */
  readonly blocked: string | null
}

/** 띠의 window.agent. */
export interface AgentBarApi {
  ready(): void
  stop(): void
  resume(): void
  /** 띠에 보인 주소를 그대로 돌려준다. 그사이 바뀌었으면 허용하지 않는다. */
  allow(blocked: string): void
  onState(callback: (state: AgentBarState) => void): void
}

export const AGENT_CHANNEL = {
  ready: 'agent:ready',
  stop: 'agent:stop',
  resume: 'agent:resume',
  allow: 'agent:allow',
  state: 'agent:state'
} as const

/** 띠의 높이(px). main이 화면의 자리를 정하므로 agent.css와 맞춘다. */
export const AGENT_BAR_HEIGHT = 44
