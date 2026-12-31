import { EventEmitter } from 'node:events'
import type { Session, WebContents } from 'electron'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createPageLog, LOG_LIMIT, type PageLog } from './page-log'

type Listener = (details: Record<string, unknown>) => void

function fakeContents(id: number): WebContents & EventEmitter {
  return Object.assign(new EventEmitter(), { id }) as unknown as WebContents & EventEmitter
}

function fakeSession() {
  const webRequest = { onCompleted: vi.fn(), onErrorOccurred: vi.fn() }
  const send = (name: 'onCompleted' | 'onErrorOccurred', details: Record<string, unknown>): void =>
    (webRequest[name].mock.calls[0][0] as Listener)(details)
  return { target: { webRequest } as unknown as Session, webRequest, send }
}

const request = { webContentsId: 1, method: 'POST', url: 'https://ex.co.kr/api', resourceType: 'xhr' }

let log: PageLog
let contents: WebContents & EventEmitter

beforeEach(() => {
  log = createPageLog()
  contents = fakeContents(1)
  log.watch(contents)
})

const say = (level: string, message: string): boolean =>
  contents.emit('console-message', {
    level,
    message,
    lineNumber: 12,
    sourceId: 'https://ex.co.kr/js/app.js?v=3'
  })

describe('createPageLog', () => {
  test('콘솔의 오류만 파일 이름, 줄 번호와 함께 모은다', () => {
    say('info', '안내')
    say('warning', '경고')
    say('error', 'TypeError: x')
    expect(log.problems(contents).errors).toEqual(['TypeError: x (app.js:12)'])
  })

  test('실패한 요청과 400 이상의 응답을 모은다', () => {
    const { target, send } = fakeSession()
    log.watchRequests(target)
    send('onCompleted', { ...request, statusCode: 200 })
    send('onCompleted', { ...request, statusCode: 500 })
    send('onErrorOccurred', { ...request, method: 'GET', error: 'net::ERR_CONNECTION_REFUSED' })
    send('onErrorOccurred', { ...request, error: 'net::ERR_ABORTED' })
    send('onCompleted', { ...request, statusCode: 404, resourceType: 'image' })
    send('onCompleted', { ...request, statusCode: 404, webContentsId: 9 })
    send('onCompleted', { ...request, statusCode: 404, webContentsId: undefined })
    expect(log.problems(contents).requests).toEqual([
      '500 POST https://ex.co.kr/api',
      'net::ERR_CONNECTION_REFUSED GET https://ex.co.kr/api'
    ])
  })

  test('같은 로그인 공간에는 한 번만 건다', () => {
    const { target, webRequest } = fakeSession()
    log.watchRequests(target)
    log.watchRequests(target)
    expect(webRequest.onCompleted).toHaveBeenCalledTimes(1)
  })

  test('최근 것만 남기고 아주 긴 문구와 파일 이름은 줄인다', () => {
    for (let index = 0; index <= LOG_LIMIT; index += 1) say('error', `오류 ${index}`)
    say('error', '가'.repeat(9000))
    const { errors } = log.problems(contents)
    expect(errors).toHaveLength(LOG_LIMIT)
    expect(errors[0]).toBe('오류 2 (app.js:12)')
    // 가리기 전에 짧게 자르면 잘린 비밀값이 남는다. 제보 글에서 가린 뒤에 줄인다.
    expect(errors.at(-1)!.length).toBeGreaterThan(3000)
    expect(errors.at(-1)!.length).toBeLessThan(4100)
  })

  test('새 문서를 열면 비우고, 문서 안의 이동에는 남긴다', () => {
    say('error', 'x')
    // 내려받기로 끝나는 이동은 시작만 하고 화면은 그대로다.
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    contents.emit('did-navigate-in-page')
    expect(log.problems(contents).errors).toHaveLength(1)
    contents.emit('did-navigate', {}, 'https://ex.co.kr/', 200)
    expect(log.problems(contents).errors).toEqual([])
  })

  test('오류 화면으로 열린 문서는 비운 뒤에도 그 응답을 남긴다', () => {
    const { target, send } = fakeSession()
    log.watchRequests(target)
    const main = { ...request, resourceType: 'mainFrame', statusCode: 500, url: 'https://ex.co.kr/save' }
    // 작은 오류 화면은 본문을 다 받은 일이 문서가 자리 잡기 전에 올 수 있다.
    send('onCompleted', main)
    contents.emit('did-navigate', {}, 'https://ex.co.kr/save', 500)
    send('onCompleted', main)
    expect(log.problems(contents).requests).toEqual(['500 화면 https://ex.co.kr/save'])
    contents.emit('did-navigate', {}, 'https://ex.co.kr/list', 200)
    expect(log.problems(contents).requests).toEqual([])
  })

  test('본문 없는 오류 응답처럼 문서가 자리 잡지 않아도 남긴다', () => {
    const { target, send } = fakeSession()
    log.watchRequests(target)
    send('onCompleted', { ...request, resourceType: 'mainFrame', statusCode: 500, url: 'https://ex.co.kr/save' })
    expect(log.problems(contents).requests).toEqual(['500 화면 https://ex.co.kr/save'])
  })

  test('닫은 화면의 것은 버린다', () => {
    say('error', 'x')
    contents.emit('destroyed')
    expect(log.problems(contents)).toEqual({ errors: [], requests: [] })
  })

  test('어느 화면에서 난 오류인지 함께 알린다', () => {
    const { target, send } = fakeSession()
    const from: (string | null)[] = []
    log.follow(contents, (_kind, _text, source) => from.push(source))
    log.watchRequests(target)
    const inner = { url: 'https://in.co.kr/a' }
    contents.emit('console-message', { level: 'error', message: 'x', sourceId: '', lineNumber: 1, frame: inner })
    send('onCompleted', { ...request, statusCode: 500, frame: inner })
    send('onCompleted', { ...request, statusCode: 500, resourceType: 'subFrame', url: 'https://sub.co.kr/', frame: inner })
    send('onCompleted', { ...request, statusCode: 500 })
    // 콘솔 이벤트의 frame은 안쪽 iframe에서 난 오류에도 바깥 화면을 가리킨다.
    expect(from).toEqual([null, 'https://in.co.kr/a', 'https://sub.co.kr/', null])
  })

  test('따라가는 동안 새로 생긴 오류를 알려 준다', () => {
    const { target, send } = fakeSession()
    const heard: string[] = []
    const stop = log.follow(contents, (kind, text) => heard.push(`${kind} ${text}`))
    log.watchRequests(target)
    say('error', 'x')
    send('onCompleted', { ...request, statusCode: 500 })
    send('onCompleted', { ...request, statusCode: 500, webContentsId: 9 })
    contents.emit('did-navigate', {}, 'https://ex.co.kr/', 200)
    stop()
    say('error', 'y')
    expect(heard).toEqual(['errors x (app.js:12)', 'requests 500 POST https://ex.co.kr/api'])
  })
})
