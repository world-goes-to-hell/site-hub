// Claude Code가 실행하는 MCP 서버. 요청을 켜져 있는 Site.Hub에 넘기기만 한다.
// 설치한 앱의 실행 파일을 ELECTRON_RUN_AS_NODE=1로 실행하므로 electron을 불러오지 않는다.
import { createLineReader } from '../shared/agent-pipe'
import { createHubClient } from './client'
import { handleMcp } from './mcp'

const LINE_LIMIT = 4 * 1024 * 1024
const PARSE_ERROR = { jsonrpc: '2.0', id: null, error: { code: -32700, message: '잘못된 JSON입니다.' } }

const [file] = process.argv.slice(2)
if (!file) {
  process.stderr.write('연결 파일의 경로가 필요합니다. 설정에서 등록 명령을 다시 복사하세요.\n')
  process.exit(1)
}

const client = createHubClient(file)
const readLines = createLineReader(LINE_LIMIT)
const send = (message: object): void => {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

async function answer(line: string): Promise<void> {
  let message: unknown
  try {
    message = JSON.parse(line)
  } catch {
    return send(PARSE_ERROR)
  }
  const response = await handleMcp(message, client)
  if (response) send(response)
}

process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  const lines = readLines(String(chunk))
  if (!lines) process.exit(1)
  lines.filter((line) => line.trim() !== '').forEach((line) => void answer(line))
})
// Claude Code가 끝나면 창을 닫도록 연결을 끊는다.
process.stdin.on('end', () => {
  client.close()
  process.exit(0)
})
