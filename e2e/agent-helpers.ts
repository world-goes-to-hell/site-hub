import { spawn } from 'node:child_process'
import { join } from 'node:path'

const BRIDGE = join(__dirname, '../out/main/agent-bridge.js')
/** Node에서 불러오면 실행 파일의 경로다. */
const ELECTRON = require('electron') as unknown as string

export interface ToolAnswer {
  readonly text: string
  /** JPEG의 base64. */
  readonly image?: string
}

export interface McpClient {
  call(name: string, args?: object): Promise<ToolAnswer>
  /** 지금까지 받은 모든 답. */
  readonly output: string
  close(): Promise<void>
}

/** Claude Code가 하는 것처럼 bridge를 실행하고 MCP로 말한다. */
export async function startMcp(connectionFile: string): Promise<McpClient> {
  const child = spawn(ELECTRON, [BRIDGE, connectionFile], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  let output = ''
  let rest = ''
  let made = 0
  const waiting = new Map<number, (message: Record<string, unknown>) => void>()
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    output += chunk
    const lines = `${rest}${chunk}`.split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines.filter(Boolean)) {
      const message = JSON.parse(line) as { id: number } & Record<string, unknown>
      waiting.get(message.id)?.(message)
      waiting.delete(message.id)
    }
  })
  const ask = (method: string, params: object): Promise<Record<string, unknown>> => {
    made += 1
    const id = made
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    return new Promise((resolve) => waiting.set(id, resolve))
  }
  await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } })
  return {
    async call(name, args = {}) {
      const { result } = await ask('tools/call', { name, arguments: args })
      const { content } = result as { content: { type: string; text?: string; data?: string }[] }
      const image = content.find(({ type }) => type === 'image')?.data
      return { text: content.find(({ type }) => type === 'text')?.text ?? '', ...(image ? { image } : {}) }
    },
    get output() {
      return output
    },
    close: () =>
      new Promise((resolve) => {
        child.once('exit', () => resolve())
        child.stdin.end()
      })
  }
}
