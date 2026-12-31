import { describe, expect, it } from 'vitest'
import { createTraffic } from './traffic'

describe('createTraffic', () => {
  it('표시한 뒤에 시작해 끝나지 않은 요청만 센다', () => {
    const traffic = createTraffic()
    const start = (requestId: string, type = 'XHR'): void =>
      traffic.onEvent('Network.requestWillBeSent', { requestId, type })
    start('old')
    const mark = traffic.mark()
    expect(traffic.isBusy(mark)).toBe(false)
    start('a')
    start('b')
    start('icon', 'Image')
    start('page', 'Document')
    start('stream', 'EventSource')
    traffic.onEvent('Network.loadingFinished', { requestId: 'a' })
    expect(traffic.isBusy(mark)).toBe(true)
    traffic.onEvent('Network.loadingFailed', { requestId: 'b' })
    expect(traffic.isBusy(mark)).toBe(false)
  })

  it('응답의 본문을 읽지 않는 요청은 잠시 뒤에 끝난 것으로 본다', () => {
    let time = 0
    const traffic = createTraffic(() => time)
    traffic.onEvent('Network.requestWillBeSent', { requestId: 'a', type: 'Fetch' })
    time = 3000
    expect(traffic.isBusy(0)).toBe(true)
    traffic.onEvent('Network.responseReceived', { requestId: 'a' })
    time += 400
    traffic.onEvent('Network.dataReceived', { requestId: 'a' })
    time += 400
    expect(traffic.isBusy(0)).toBe(true)
    time += 200
    expect(traffic.isBusy(0)).toBe(false)
  })
})

describe('createTraffic: 떠난 문서', () => {
  it('문서가 바뀌거나 iframe이 사라지면 그 문서의 요청을 기다리지 않는다', () => {
    const traffic = createTraffic()
    const start = (requestId: string, frameId: string, loaderId: string): void =>
      traffic.onEvent('Network.requestWillBeSent', { requestId, frameId, loaderId, type: 'XHR' })
    start('a', 'top', 'L1')
    start('b', 'in', 'L2')
    traffic.onEvent('Page.frameDetached', { frameId: 'in' })
    expect(traffic.isBusy(0)).toBe(true)
    start('c', 'in2', 'L3')
    traffic.onEvent('Page.frameNavigated', { frame: { id: 'top', loaderId: 'L4' } })
    expect(traffic.isBusy(0)).toBe(false)
    start('d', 'top', 'L4')
    traffic.onEvent('Page.frameNavigated', { frame: { id: 'in', parentId: 'top', loaderId: 'L5' } })
    expect(traffic.isBusy(0)).toBe(true)
  })
})
