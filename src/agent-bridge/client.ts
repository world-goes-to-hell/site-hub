import { readFile } from 'node:fs/promises'
import { connect, type Socket } from 'node:net'
import {
  createLineReader,
  type AgentConnection,
  type PipeCancel,
  type PipeRequest,
  type PipeResponse,
  type ToolResult
} from '../shared/agent-pipe'

export interface HubClient {
  /** 언제나 답을 돌려준다. 앱에 닿지 못한 이유도 글로 준다. */
  call(name: unknown, args: unknown, key?: unknown): Promise<ToolResult>
  /** call에 준 key의 요청을 취소한다. */
  cancel(key: unknown): void
  close(): void
}

type Waiting = (result: ToolResult) => void

const OFF: ToolResult = { text: 'Site.Hub를 켜고 설정에서 "AI 조작 허용"을 켜세요.' }
const CUT: ToolResult = {
  text: 'Site.Hub와의 연결이 끊어졌습니다. 마지막 동작이 실행되었는지 화면에서 확인하세요.'
}
/** 캡처한 그림이 한 줄로 온다. */
const LINE_LIMIT = 64 * 1024 * 1024

/** 연결 하나. 끊기면 기다리던 요청에 모두 답하고 다시 쓰지 않는다. */
class Link {
  private waiting: ReadonlyMap<number, Waiting> = new Map()
  isCut = false

  constructor(private readonly socket: Socket) {
    const readLines = createLineReader(LINE_LIMIT)
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => {
      const lines = readLines(String(chunk))
      if (lines) lines.filter(Boolean).forEach((line) => this.answer(line))
      else socket.destroy()
    })
    socket.on('error', () => undefined)
    socket.on('close', () => this.cut())
  }

  ask(request: PipeRequest): Promise<ToolResult> {
    if (this.isCut) return Promise.resolve(CUT)
    return new Promise((resolve) => {
      this.waiting = new Map([...this.waiting, [request.id, resolve]])
      this.socket.write(`${JSON.stringify(request)}\n`)
    })
  }

  cancel(id: number): void {
    const message: PipeCancel = { cancel: id }
    if (this.waiting.has(id)) this.socket.write(`${JSON.stringify(message)}\n`)
  }

  close(): void {
    this.socket.destroy()
    this.cut()
  }

  private answer(line: string): void {
    const { id, result } = JSON.parse(line) as PipeResponse
    this.waiting.get(id)?.(result)
    this.waiting = new Map([...this.waiting].filter(([other]) => other !== id))
  }

  private cut(): void {
    this.isCut = true
    const { waiting } = this
    this.waiting = new Map()
    waiting.forEach((resolve) => resolve(CUT))
  }
}

async function openLink(file: string): Promise<Link> {
  const { pipe, token } = JSON.parse(await readFile(file, 'utf8')) as AgentConnection
  const socket = connect(pipe)
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve)
    socket.once('error', reject)
  })
  socket.write(`${JSON.stringify({ token })}\n`)
  return new Link(socket)
}

/** 처음 요청할 때 연결하고, 끊긴 뒤에는 연결 파일을 다시 읽어 잇는다. */
export function createHubClient(file: string): HubClient {
  let link: Promise<Link> | null = null
  const current = async (): Promise<Link> => {
    const known = await link?.catch(() => null)
    if (known && !known.isCut) return known
    link = openLink(file)
    return link
  }
  let opening: Promise<unknown> = Promise.resolve()
  let made = 0
  /** 답을 기다리는 요청의 key와 번호. */
  let keys: ReadonlyMap<unknown, number> = new Map()
  return {
    async call(name, args, key) {
      made += 1
      const id = made
      keys = new Map([...keys, [key, id]])
      // 동시에 온 요청이 연결을 따로 만들지 않게 한다.
      const ready = opening.then(current)
      opening = ready.catch(() => undefined)
      const found = await ready.catch(() => null)
      const result = found ? await found.ask({ id, name, args }) : OFF
      keys = new Map([...keys].filter(([, other]) => other !== id))
      return result
    },
    cancel(key) {
      const id = keys.get(key)
      if (id !== undefined) void link?.then((found) => found.cancel(id)).catch(() => undefined)
    },
    close() {
      void link?.then((found) => found.close()).catch(() => undefined)
    }
  }
}
