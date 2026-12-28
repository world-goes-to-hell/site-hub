import { describe, expect, it } from 'vitest'
import { parseSession, sessionOf } from './tab-session'

const A = 'https://atlas.example.co.kr/a'
const B = 'https://atlas.example.co.kr/b'

describe('탭 기억하기', () => {
  it('탭의 순서와 보고 있던 탭을 적는다', () => {
    const tabs = [
      { id: '1', siteId: 's', url: A },
      { id: '2', siteId: null, url: B }
    ]
    expect(sessionOf(tabs, '2')).toEqual({
      tabs: [{ siteId: 's', url: A }, { siteId: null, url: B }],
      active: 1
    })
    expect(sessionOf(tabs, null).active).toBeNull()
  })

  it('다시 열 수 없는 화면은 빼고 보고 있던 탭을 맞춘다', () => {
    const tabs = [
      { id: '1', siteId: 's', url: 'blob:https://atlas.example.co.kr/x' },
      { id: '2', siteId: null, url: B }
    ]
    expect(sessionOf(tabs, '2')).toEqual({ tabs: [{ siteId: null, url: B }], active: 0 })
    expect(sessionOf(tabs, '1').active).toBeNull()
  })

  it('파일의 값을 믿지 않는다', () => {
    expect([null, 'x', {}, { tabs: 'x' }].map(parseSession)).toEqual([null, null, null, null])
    const raw = { tabs: [{ siteId: 's', url: 'file:///c:/x' }, { siteId: 1, url: A }, { siteId: 's', url: A }], active: 2 }
    expect(parseSession(raw)).toEqual({ tabs: [{ siteId: 's', url: A }], active: 0 })
    expect(parseSession({ tabs: Array(80).fill({ siteId: null, url: A }), active: 0 })?.tabs).toHaveLength(50)
  })
})
