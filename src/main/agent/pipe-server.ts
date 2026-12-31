import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLineReader, type AgentConnection, type PipeResponse } from '../../shared/agent-pipe'
import { isRecord } from '../store/list-file'
import type { AgentService } from './agent-service'

export const CONNECTION_FILE = 'agent-connection.json'
const LINE_LIMIT = 1024 * 1024
/** 토큰을 보내지 않는 연결을 열어 두지 않는다. */
const HELLO_LIMIT_MS = 5000

export interface PipeServerDeps {
  /** 연결 정보를 적을 사용자 데이터 폴더. */
  readonly dir: string
  readonly service: Pick<AgentService, 'call' | 'disconnect'>
}

export interface PipeServer {
  close(): Promise<void>
}

function pipePath(): string {
  const name = `site-hub-agent-${randomUUID()}`
  return process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`)
}

function parseLine(line: string): Readonly<Record<string, unknown>> | null {
  try {
    const raw: unknown = JSON.parse(line)
    return isRecord(raw) ? raw : null
  } catch {
    return null
  }
}

function isToken(given: unknown, token: string): boolean {
  if (typeof given !== 'string') return false
  const [a, b] = [Buffer.from(given), Buffer.from(token)]
  return a.length === b.length && timingSafeEqual(a, b)
}

/** 형식이 틀린 요청이 오면 그 연결만 끊는다. */
function serve(socket: Socket, token: string, service: PipeServerDeps['service']): void {
  const connectionId = randomUUID()
  const readLines = createLineReader(LINE_LIMIT)
  let isTrusted = false
  /** 답하지 않은 요청. 취소할 때 쓴다. */
  let running: ReadonlyMap<number, AbortController> = new Map()
  const timer = setTimeout(() => socket.destroy(), HELLO_LIMIT_MS)

  const accept = (line: string): boolean => {
    const message = parseLine(line)
    if (!message) return false
    if (!isTrusted) {
      isTrusted = isToken(message['token'], token)
      if (isTrusted) clearTimeout(timer)
      return isTrusted
    }
    const { id, name, args, cancel } = message
    if (typeof cancel === 'number') {
      running.get(cancel)?.abort()
      return true
    }
    if (typeof id !== 'number') return false
    const controller = new AbortController()
    running = new Map([...running, [id, controller]])
    void service.call(connectionId, name, args, controller.signal).then((result) => {
      running = new Map([...running].filter(([other]) => other !== id))
      const response: PipeResponse = { id, result }
      if (!socket.destroyed) socket.write(`${JSON.stringify(response)}\n`)
    })
    return true
  }
  socket.setEncoding('utf8')
  socket.on('data', (chunk) => {
    const lines = readLines(String(chunk))
    if (socket.destroyed) return
    if (!lines?.every((line) => line === '' || accept(line))) socket.destroy()
  })
  // 끊긴 이유와 상관없이 close가 온다.
  socket.on('error', () => undefined)
  socket.on('close', () => {
    clearTimeout(timer)
    if (isTrusted) service.disconnect(connectionId)
  })
}

export async function startPipeServer({ dir, service }: PipeServerDeps): Promise<PipeServer> {
  const connection: AgentConnection = { pipe: pipePath(), token: randomBytes(32).toString('hex') }
  const file = join(dir, CONNECTION_FILE)
  let sockets: ReadonlySet<Socket> = new Set()
  const server = createServer((socket) => {
    sockets = new Set([...sockets, socket])
    socket.once('close', () => {
      sockets = new Set([...sockets].filter((other) => other !== socket))
    })
    serve(socket, connection.token, service)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(connection.pipe, resolve)
  })
  const stop = (): Promise<void> => {
    const closed = new Promise<void>((resolve) => server.close(() => resolve()))
    sockets.forEach((socket) => socket.destroy())
    return closed
  }
  try {
    await writeFile(file, JSON.stringify(connection), { mode: 0o600 })
  } catch (error) {
    await stop()
    throw error
  }
  return {
    close: async () => {
      await stop()
      await rm(file, { force: true })
    }
  }
}
