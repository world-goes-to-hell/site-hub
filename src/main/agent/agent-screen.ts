import type { ToolResult } from '../../shared/agent-pipe'
import type { AgentStep } from '../../shared/agent-tools'
import type { Site } from '../../shared/types'
import type { SiteContents } from '../autofill/controller'

export interface ScreenOptions {
  readonly id: string
  readonly site: Site
  /** 메모리에만 두는 로그인 공간. */
  readonly partition: string
  /** null이면 자동으로 채우지 않는다. */
  readonly accountId: string | null
  /** 중지했거나, 기능을 껐거나, 이 화면을 닫았다. */
  isStopped(): boolean
  onStop(): void
  onResume(): void
  /** 사용자가 창을 닫았거나 화면을 더 쓸 수 없다. */
  onClosed(): void
}

/** AI 전용 창 하나. */
export interface AgentScreen {
  readonly contents: SiteContents
  load(url: string): Promise<string>
  read(filter?: string): Promise<string>
  /** signal이 끊기면 남은 동작을 버린다. shot은 끝난 뒤 함께 캡처할 요소이고, 'page'는 화면 전체다. */
  act(steps: readonly AgentStep[], signal: AbortSignal, shot?: string): Promise<ToolResult>
  shot(target?: string): Promise<ToolResult>
  /** 중지 상태나 사이트 정보가 바뀐 뒤에 띠를 다시 그린다. */
  update(): void
  /** 창을 닫고 로그인 정보를 지운다. */
  close(): Promise<void>
}
