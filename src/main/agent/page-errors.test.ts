import { describe, expect, it } from 'vitest'
import { createPageErrors } from './page-errors'

function setup() {
  const heard: string[] = []
  const errors = createPageErrors((text, frames) =>
    heard.push(`${text} @ ${frames?.map(({ url }) => url).join(' < ') ?? '모름'}`)
  )
  const go = (id: string, url: string, parentId?: string): void =>
    errors.onEvent('Page.frameNavigated', { frame: { id, url, parentId } })
  const context = (id: number, frameId: string, session?: string, origin = `https://${frameId.toLowerCase()}.co.kr`): void =>
    errors.onEvent('Runtime.executionContextCreated', { context: { id, origin, auxData: { frameId } } }, session)
  const say = (id: number, session?: string, type = 'error'): void =>
    errors.onEvent('Runtime.consoleAPICalled', { type, executionContextId: id, args: [{ value: '실패' }, { description: 'Error: x' }] }, session)
  return { heard, errors, go, context, say }
}

describe('createPageErrors', () => {
  it('오류를 낸 frame부터 바깥 화면까지의 주소를 함께 알린다', () => {
    const { heard, errors, go, context, say } = setup()
    go('A', 'https://a.co.kr/')
    go('B', 'https://b.co.kr/', 'A')
    context(1, 'A')
    context(1, 'B', 's1')
    say(1)
    say(1, 's1')
    say(1, undefined, 'log')
    errors.onEvent('Page.navigatedWithinDocument', { frameId: 'A', url: 'https://a.co.kr/next' })
    errors.onEvent('Runtime.exceptionThrown', {
      exceptionDetails: { text: 'Uncaught', executionContextId: 1, exception: { description: 'TypeError: y' } }
    })
    expect(heard).toEqual([
      '실패 Error: x @ https://a.co.kr/',
      '실패 Error: x @ https://b.co.kr/ < https://a.co.kr/',
      'TypeError: y @ https://a.co.kr/next'
    ])
  })

  it('기록한 주소와 실제 출처가 다르면 모르는 것으로 본다', () => {
    const { heard, go, context, say } = setup()
    go('A', 'https://a.co.kr/')
    go('B', 'https://a.co.kr/in', 'A')
    go('C', 'about:blank', 'A')
    context(1, 'B', 's1', 'https://blocked.co.kr')
    context(2, 'C', undefined, 'https://a.co.kr')
    context(3, 'C', undefined, 'https://blocked.co.kr')
    say(1, 's1')
    say(2)
    say(3)
    expect(heard).toEqual([
      '실패 Error: x @ 모름',
      '실패 Error: x @ about:blank < https://a.co.kr/',
      '실패 Error: x @ 모름'
    ])
  })

  it('어디에서 났는지 모르면 그렇게 알린다', () => {
    const { heard, go, context, say } = setup()
    say(9)
    go('B', 'https://b.co.kr/', 'gone')
    context(2, 'B')
    say(2)
    expect(heard).toEqual(['실패 Error: x @ 모름', '실패 Error: x @ 모름'])
  })
})
