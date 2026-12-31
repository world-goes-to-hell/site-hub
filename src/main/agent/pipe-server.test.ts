import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHubClient } from '../../agent-bridge/client'
import { CONNECTION_FILE, startPipeServer, type PipeServer } from './pipe-server'

let dir: string
let server: PipeServer
const service = {
  call: vi.fn(async (_id: string, name: unknown, _args?: unknown, _signal?: AbortSignal) => ({
    text: `답: ${String(name)}`
  })),
  disconnect: vi.fn()
}
const file = (): string => join(dir, CONNECTION_FILE)
const info = async (): Promise<{ pipe: string; token: string }> =>
  JSON.parse(await readFile(file(), 'utf8'))

/** 연결한 뒤 글을 보내고, 끊길 때까지 받은 글을 모은다. */
async function sendRaw(...chunks: readonly (string | Buffer)[]): Promise<string> {
  const { pipe } = await info()
  return new Promise((resolve) => {
    let got = ''
    const socket: Socket = connect(pipe, () => chunks.forEach((chunk) => socket.write(chunk)))
    socket.setEncoding('utf8').on('data', (data) => (got += String(data)))
    socket.on('error', () => undefined)
    socket.on('close', () => resolve(got))
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  dir = await mkdtemp(join(tmpdir(), 'hub-pipe-'))
  server = await startPipeServer({ dir, service })
})

afterEach(async () => {
  await server.close()
  await rm(dir, { recursive: true, force: true })
})

describe('startPipeServer', () => {
  it('bridge가 보낸 요청에 답하고, 같은 연결은 같은 id로 부른다', async () => {
    const client = createHubClient(file())
    const [first, second] = await Promise.all([client.call('sites', {}), client.call('read', { filter: '가' })])
    expect([first, second]).toEqual([{ text: '답: sites' }, { text: '답: read' }])
    const ids = service.call.mock.calls.map(([id]) => id)
    expect(ids[0]).toBe(ids[1])
    client.close()
    await vi.waitFor(() => expect(service.disconnect).toHaveBeenCalledWith(ids[0]))
  })

  it('토큰이 틀리면 끊고 요청을 처리하지 않는다', async () => {
    const got = await sendRaw('{"token":"wrong"}\n{"id":1,"name":"sites"}\n')
    expect(got).toBe('')
    expect(service.call).not.toHaveBeenCalled()
  })

  it('JSON이 아니거나 너무 긴 요청은 그 연결만 끊는다', async () => {
    const { token } = await info()
    const client = createHubClient(file())
    await client.call('sites', {})
    await sendRaw(`${JSON.stringify({ token })}\n{"id":1,`, 'oops\n')
    await sendRaw(`${JSON.stringify({ token })}\n`, Buffer.alloc(1024 * 1024 + 10, 97))
    await sendRaw(`${JSON.stringify({ token })}\nnull\n`)
    expect(service.call).toHaveBeenCalledTimes(1)
    expect(await client.call('read', {})).toEqual({ text: '답: read' })
    client.close()
  })

  it('나뉘어 온 한글도 그대로 읽는다', async () => {
    const { token } = await info()
    const { pipe } = await info()
    const line = Buffer.from(`${JSON.stringify({ id: 1, name: 'read', args: { filter: '김하나' } })}\n`)
    const socket = connect(pipe)
    socket.write(`${JSON.stringify({ token })}\n`)
    const cut = line.indexOf(Buffer.from('하')) + 1
    socket.write(line.subarray(0, cut))
    await new Promise((done) => setTimeout(done, 30))
    socket.write(line.subarray(cut))
    await vi.waitFor(() =>
      expect(service.call).toHaveBeenCalledWith(
        expect.any(String),
        'read',
        { filter: '김하나' },
        expect.anything()
      )
    )
    socket.destroy()
  })

  it('취소한 요청만 앱에 알린다', async () => {
    const signals: AbortSignal[] = []
    service.call.mockImplementation((_id, _name, _args, signal) => {
      signals.push(signal!)
      return new Promise(() => undefined)
    })
    const client = createHubClient(file())
    void client.call('act', {}, 'x')
    void client.call('act', {}, 7)
    await vi.waitFor(() => expect(signals).toHaveLength(2))
    client.cancel('x')
    await vi.waitFor(() => expect(signals[0].aborted).toBe(true))
    expect(signals[1].aborted).toBe(false)
    client.close()
    service.call.mockImplementation(async (_id, name) => ({ text: `답: ${String(name)}` }))
  })

  it('닫으면 연결 파일을 지우고 연결을 끊는다', async () => {
    const client = createHubClient(file())
    await client.call('sites', {})
    await server.close()
    await expect(access(file())).rejects.toThrow()
    await vi.waitFor(() => expect(service.disconnect).toHaveBeenCalled())
    expect(await client.call('sites', {})).toEqual({
      text: 'Site.Hub를 켜고 설정에서 "AI 조작 허용"을 켜세요.'
    })
  })
})

describe('createHubClient', () => {
  it('앱을 다시 켜면 새 연결 파일로 이어진다', async () => {
    const client = createHubClient(file())
    await client.call('sites', {})
    await server.close()
    server = await startPipeServer({ dir, service })
    expect(await client.call('read', {})).toEqual({ text: '답: read' })
    client.close()
  })

  it('답을 기다리는 중에 끊기면 기다리지 않고 알린다', async () => {
    service.call.mockImplementationOnce(() => new Promise(() => undefined))
    const client = createHubClient(file())
    const waiting = client.call('act', {})
    await vi.waitFor(() => expect(service.call).toHaveBeenCalled())
    await server.close()
    expect(await waiting).toEqual({ text: expect.stringContaining('끊어졌습니다') })
  })
})
