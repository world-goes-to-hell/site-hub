import { randomUUID } from 'node:crypto'
import type { ToolResult } from '../../shared/agent-pipe'
import { parseCall, type AgentCall } from '../../shared/agent-tools'
import { maskText } from '../../shared/report-text'
import type { AgentStatus } from '../../shared/ipc-shell'
import type { AccountSummary, Result, Site } from '../../shared/types'
import type { SiteContents, SiteTab } from '../autofill/controller'
import type { AgentScreen, ScreenOptions } from './agent-screen'
import { pickSite } from './pick-site'

export const MAX_SCREENS = 3

export interface AgentServiceDeps {
  sites(): readonly Site[]
  accounts(siteId: string): readonly AccountSummary[]
  createScreen(options: ScreenOptions): AgentScreen
  onChange(): void
}

export interface AgentService {
  /** 언제나 답을 돌려준다. 실패한 이유도 글로 준다. */
  call(connectionId: string, name: unknown, args: unknown, signal?: AbortSignal): Promise<ToolResult>
  disconnect(connectionId: string): void
  setEnabled(enabled: boolean): void
  /** 모든 연결의 남은 동작을 버리고, resume할 때까지 거부한다. */
  stop(): void
  resume(): void
  status(): AgentStatus
  /** 사이트나 계정이 바뀐 뒤에 부른다. */
  sync(): void
  /** AI 화면이 아니면 null이다. */
  tabOf(contents: SiteContents): SiteTab | null
  destroy(): void
}

interface Opened {
  readonly id: string
  readonly siteId: string
  readonly accountId: string | null
  readonly screen: AgentScreen
}

type OpenCall = Extract<AgentCall, { name: 'open' }>

const ENV_LABEL = { dev: '개발', prod: '운영(읽기와 캡처만)', common: '공통' } as const
const OFF = 'AI 조작이 꺼져 있습니다. Site.Hub의 설정에서 "AI 조작 허용"을 켜세요.'
const STOPPED =
  '사용자가 AI 조작을 중지했습니다. 다시 시도하지 말고 사용자에게 알리세요. 사용자가 "다시 허용"을 누르면 이어서 할 수 있습니다.'
const CANCELLED = '요청이 취소되어 실행하지 않았습니다.'
const NOT_OPEN = '열어 둔 화면이 없습니다. 먼저 open으로 사이트를 여세요.'

const say = (text: string): ToolResult => ({ text })
const refuse = (reason: string): { ok: false; reason: string } => ({ ok: false, reason })

function pickAccount(
  { env }: Site,
  accounts: readonly AccountSummary[],
  label: string | undefined
): Result<string | null> {
  if (env === 'prod') {
    return label === undefined
      ? { ok: true, value: null }
      : refuse('운영에서는 사용자가 AI 창에서 직접 로그인해야 합니다. account를 빼세요.')
  }
  const labels = accounts.map((account) => account.label).join(', ')
  if (label === undefined) {
    if (accounts.length <= 1) return { ok: true, value: accounts[0]?.id ?? null }
    return refuse(`저장한 계정이 여럿입니다. account로 고르세요: ${labels}`)
  }
  const found = accounts.filter((account) => account.label === label)
  if (found.length === 1) return { ok: true, value: found[0].id }
  return refuse(
    found.length > 1
      ? '표시 이름이 같은 계정이 여럿입니다. 사용자에게 이름을 바꿔 달라고 하세요.'
      : `저장한 계정이 아닙니다. 고를 수 있는 계정: ${labels || '없음'}`
  )
}

class HubAgentService implements AgentService {
  private enabled = false
  private stopped = false
  private opened: ReadonlyMap<string, Opened> = new Map()
  /** 연결마다 앞의 요청이 끝나기를 기다린다. */
  private tails: ReadonlyMap<string, Promise<unknown>> = new Map()

  /** 연결이 끊기면 그 연결의 요청을 버린다. */
  private lines: ReadonlyMap<string, AbortController> = new Map()
  /** 중지하거나 끄면 그때까지 받은 요청을 모두 버린다. 바로 다시 허용해도 이어지지 않는다. */
  private batch = new AbortController()

  constructor(private readonly deps: AgentServiceDeps) {}

  call(
    connectionId: string,
    name: unknown,
    args: unknown,
    signal?: AbortSignal
  ): Promise<ToolResult> {
    const line = this.lines.get(connectionId) ?? new AbortController()
    this.lines = new Map([...this.lines, [connectionId, line]])
    const signals = [line.signal, this.batch.signal, ...(signal ? [signal] : [])]
    const before = this.tails.get(connectionId) ?? Promise.resolve()
    const done = before.then(() =>
      this.answer(connectionId, name, args, AbortSignal.any(signals))
    )
    this.tails = new Map([...this.tails, [connectionId, done]])
    return done
  }

  disconnect(connectionId: string): void {
    this.lines.get(connectionId)?.abort()
    this.lines = new Map([...this.lines].filter(([id]) => id !== connectionId))
    this.tails = new Map([...this.tails].filter(([id]) => id !== connectionId))
    this.drop(connectionId)
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) this.abandon()
    if (!enabled) this.closeAll()
    this.deps.onChange()
  }

  stop(): void {
    this.setStopped(true)
  }

  resume(): void {
    this.setStopped(false)
  }

  status(): AgentStatus {
    return { enabled: this.enabled, stopped: this.stopped, connections: this.opened.size }
  }

  sync(): void {
    const sites = this.deps.sites()
    const isAlive = ({ siteId, accountId }: Opened): boolean =>
      sites.some(({ id }) => id === siteId) &&
      (accountId === null || this.deps.accounts(siteId).some(({ id }) => id === accountId))
    ;[...this.opened].filter(([, each]) => !isAlive(each)).forEach(([id]) => this.drop(id))
    this.opened.forEach(({ screen }) => screen.update())
  }

  tabOf(contents: SiteContents): SiteTab | null {
    const found = [...this.opened.values()].find(({ screen }) => screen.contents === contents)
    if (!found) return null
    const { id, siteId, accountId } = found
    return { id, siteId, accountId, contents, fillOnly: true }
  }

  destroy(): void {
    this.enabled = false
    this.abandon()
    this.closeAll()
  }

  private abandon(): void {
    this.batch.abort()
    this.batch = new AbortController()
  }

  private setStopped(stopped: boolean): void {
    if (this.stopped === stopped) return
    this.stopped = stopped
    if (stopped) this.abandon()
    this.opened.forEach(({ screen }) => screen.update())
    this.deps.onChange()
  }

  private refusal(): string | null {
    if (!this.enabled) return OFF
    return this.stopped ? STOPPED : null
  }

  private async answer(
    connectionId: string,
    name: unknown,
    args: unknown,
    signal: AbortSignal
  ): Promise<ToolResult> {
    const refused = this.refusal() ?? (signal.aborted ? CANCELLED : null)
    if (refused) return say(refused)
    const parsed = parseCall(name, args)
    if (!parsed.ok) return say(parsed.reason)
    try {
      return await this.run(connectionId, parsed.value, signal)
    } catch (error) {
      return say(maskText(error instanceof Error ? error.message : String(error)))
    }
  }

  private async run(
    connectionId: string,
    call: AgentCall,
    signal: AbortSignal
  ): Promise<ToolResult> {
    if (call.name === 'sites') return say(this.siteList())
    if (call.name === 'open') return say(await this.open(connectionId, call))
    const screen = this.opened.get(connectionId)?.screen
    if (!screen) return say(NOT_OPEN)
    switch (call.name) {
      case 'read':
        return say(await screen.read(call.filter))
      case 'act':
        return screen.act(call.steps, signal, call.shot)
      case 'shot':
        return screen.shot(call.target)
      case 'close':
        this.drop(connectionId)
        return say('창을 닫고 로그인 정보를 지웠습니다.')
    }
  }

  private siteList(): string {
    const lines = this.deps
      .sites()
      .filter(({ env }) => env !== 'common')
      .map(({ id, name, project, env }) => {
        const labels = env === 'dev' ? this.deps.accounts(id).map(({ label }) => label) : []
        const accounts = labels.length > 0 ? ` | 계정: ${labels.join(', ')}` : ''
        return `${id} | ${name} | ${project ?? '프로젝트 없음'} | ${ENV_LABEL[env]}${accounts}`
      })
    return lines.length > 0
      ? ['id | 이름 | 프로젝트 | 환경 | 계정', ...lines].join('\n')
      : '개발이나 운영으로 등록한 사이트가 없습니다.'
  }

  private async open(connectionId: string, { site: wanted, account, path }: OpenCall): Promise<string> {
    const target = pickSite(wanted, path, this.deps.sites())
    if (!target.ok) return `${target.reason}\n${this.siteList()}`
    const { site, address } = target.value
    const picked = pickAccount(site, this.deps.accounts(site.id), account)
    if (!picked.ok) return picked.reason
    const current = this.opened.get(connectionId)
    if (current?.siteId === site.id && current.accountId === picked.value) {
      return current.screen.load(address)
    }
    if (!current && this.opened.size >= MAX_SCREENS) {
      return `AI 창은 동시에 ${MAX_SCREENS}개까지 열 수 있습니다. 다른 AI 연결의 창을 닫은 뒤 다시 시도하세요.`
    }
    this.drop(connectionId)
    return this.create(connectionId, site, picked.value).load(address)
  }

  private create(connectionId: string, site: Site, accountId: string | null): AgentScreen {
    const id = randomUUID()
    const isOpen = (): boolean => this.opened.get(connectionId)?.id === id
    const screen = this.deps.createScreen({
      id,
      site,
      accountId,
      // 지난 로그인 정보를 지우는 중인 공간을 다시 쓰지 않도록 창마다 새로 만든다.
      partition: `agent-${id}-${site.id}-${accountId ?? 'none'}`,
      isStopped: () => this.refusal() !== null || !isOpen(),
      onStop: () => this.stop(),
      onResume: () => this.resume(),
      onClosed: () => {
        if (isOpen()) this.drop(connectionId)
      }
    })
    this.opened = new Map([...this.opened, [connectionId, { id, siteId: site.id, accountId, screen }]])
    this.deps.onChange()
    return screen
  }

  private drop(connectionId: string): void {
    const found = this.opened.get(connectionId)
    if (!found) return
    this.opened = new Map([...this.opened].filter(([id]) => id !== connectionId))
    // 화면이 이미 없으면 지울 것도 없다.
    found.screen.close().catch(() => undefined)
    this.deps.onChange()
  }

  private closeAll(): void {
    ;[...this.opened.keys()].forEach((id) => this.drop(id))
  }
}

export function createAgentService(deps: AgentServiceDeps): AgentService {
  return new HubAgentService(deps)
}
