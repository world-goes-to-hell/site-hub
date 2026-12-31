import type { AgentStatus } from '../../shared/ipc-shell'
import type { Result } from '../../shared/types'
import type { AgentService } from './agent-service'
import type { PipeServer } from './pipe-server'

export interface AgentControlDeps {
  readonly service: Pick<AgentService, 'setEnabled' | 'status'>
  saved(): boolean
  save(enabled: boolean): Promise<void>
  /** AI의 연결을 받기 시작한다. */
  start(): Promise<PipeServer>
}

export interface AgentControl {
  /** 앱을 켤 때 부른다. 켜 둔 설정이면 연결을 받는다. */
  start(): Promise<void>
  status(): AgentStatus
  set(enabled: boolean): Promise<Result<AgentStatus>>
  /** 앱을 끝낼 때 부른다. 설정은 그대로 둔다. */
  dispose(): Promise<void>
}

const FAILED = 'AI 조작 설정을 바꾸지 못했습니다. 다시 시도하세요.'

export function createAgentControl({ service, saved, save, start }: AgentControlDeps): AgentControl {
  let server: PipeServer | null = null
  /** 켜고 끄는 일이 겹치지 않게 차례로 한다. */
  let tail: Promise<unknown> = Promise.resolve()

  const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
    const done = tail.then(task)
    tail = done.catch(() => undefined)
    return done
  }
  const turnOn = async (): Promise<void> => {
    server ??= await start()
    service.setEnabled(true)
  }
  const turnOff = async (): Promise<void> => {
    service.setEnabled(false)
    const closing = server
    server = null
    // 연결 파일을 지우지 못해도 끈 것이다. 다음에 켤 때 새로 쓴다.
    await closing?.close().catch(() => undefined)
  }
  return {
    start: () => inOrder(async () => (saved() ? turnOn() : undefined)),
    status: () => service.status(),
    set: (enabled) =>
      inOrder(async (): Promise<Result<AgentStatus>> => {
        try {
          await (enabled ? turnOn() : turnOff())
          await save(enabled)
          return { ok: true, value: service.status() }
        } catch {
          return { ok: false, reason: FAILED }
        }
      }),
    dispose: () => inOrder(turnOff)
  }
}

/** 사용자가 터미널에 붙여 넣어 Claude Code에 등록하는 명령. */
export function registerCommand(exe: string, script: string, file: string): string {
  const paths = [exe, script, file].map((path) => `"${path}"`).join(' ')
  return `claude mcp add site-hub --scope user -e ELECTRON_RUN_AS_NODE=1 -- ${paths}`
}
