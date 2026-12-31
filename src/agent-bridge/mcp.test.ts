import { describe, expect, it, vi } from 'vitest'
import { AGENT_TOOLS } from '../shared/agent-tools'
import { handleMcp } from './mcp'

const call = vi.fn(async (name: unknown) => {
  if (name === 'act') return { text: '결과', image: 'efgh' }
  return name === 'shot' ? { image: 'abcd' } : { text: '목록' }
})
const cancel = vi.fn()
const client = { call, cancel }
const ask = (method: string, params?: object, id: unknown = 1) =>
  handleMcp({ jsonrpc: '2.0', id, method, params }, client)

describe('handleMcp', () => {
  it('클라이언트가 말한 버전으로 시작한다', async () => {
    expect(await ask('initialize', { protocolVersion: '2025-03-26' })).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'site-hub' } }
    })
  })

  it('도구의 목록을 준다', async () => {
    expect(await ask('tools/list')).toMatchObject({ result: { tools: AGENT_TOOLS } })
    expect(await ask('ping')).toMatchObject({ result: {} })
  })

  it('도구를 부르고 글이나 그림으로 답한다', async () => {
    expect(await ask('tools/call', { name: 'read', arguments: { filter: '가' } }, 'x')).toEqual({
      jsonrpc: '2.0',
      id: 'x',
      result: { content: [{ type: 'text', text: '목록' }] }
    })
    expect(call).toHaveBeenCalledWith('read', { filter: '가' }, 'x')
    expect(await ask('tools/call', { name: 'shot' })).toMatchObject({
      result: { content: [{ type: 'image', data: 'abcd', mimeType: 'image/jpeg' }] }
    })
  })

  it('글과 그림을 함께 준다', async () => {
    expect(await ask('tools/call', { name: 'act' })).toMatchObject({
      result: { content: [{ type: 'text', text: '결과' }, { type: 'image', data: 'efgh' }] }
    })
  })

  it('취소 알림을 전한다', async () => {
    const message = { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 4 } }
    expect(await handleMcp(message, client)).toBeNull()
    expect(cancel).toHaveBeenCalledWith(4)
  })

  it('알림에는 답하지 않고, 모르는 요청은 오류로 답한다', async () => {
    expect(await handleMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, client)).toBeNull()
    expect(await ask('resources/list')).toMatchObject({ error: { code: -32601 } })
    expect(await handleMcp('hello', client)).toMatchObject({ id: null, error: { code: -32600 } })
  })
})
