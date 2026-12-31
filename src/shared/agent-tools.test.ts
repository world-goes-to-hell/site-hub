import { describe, expect, it } from 'vitest'
import { AGENT_TOOLS, parseCall } from './agent-tools'

const act = (...steps: unknown[]) => parseCall('act', { steps })

describe('AGENT_TOOLS', () => {
  it('도구 6개를 정의한다', () => {
    expect(AGENT_TOOLS.map((tool) => tool.name)).toEqual([
      'sites',
      'open',
      'read',
      'act',
      'shot',
      'close'
    ])
  })
})

describe('parseCall', () => {
  it('값이 없는 도구를 받는다', () => {
    expect(parseCall('sites', undefined)).toEqual({ ok: true, value: { name: 'sites' } })
    expect(parseCall('read', {})).toEqual({ ok: true, value: { name: 'read' } })
  })

  it('모르는 도구와 필요한 값이 없는 호출을 거부한다', () => {
    expect(parseCall('eval', {}).ok).toBe(false)
    expect(parseCall(1, {}).ok).toBe(false)
    expect(parseCall('open', {}).ok).toBe(false)
    expect(parseCall('open', { site: 3 }).ok).toBe(false)
    expect(parseCall('act', []).ok).toBe(false)
  })

  it('경로는 같은 서버의 경로만 받는다', () => {
    expect(parseCall('open', { site: 'a', path: '/dev/list?x=1' }).ok).toBe(true)
    expect(parseCall('open', { site: 'a', path: '//evil.co.kr' }).ok).toBe(false)
    expect(parseCall('open', { site: 'a', path: '/\\evil.co.kr' }).ok).toBe(false)
    expect(parseCall('open', { site: 'a', path: 'https://evil.co.kr' }).ok).toBe(false)
  })

  it('모든 동작을 받는다', () => {
    const steps = [
      { do: 'fill', target: 'textbox 이름', value: '' },
      { do: 'select', target: 'f0e1', value: '대기' },
      { do: 'click', target: 'button 저장', accept: true },
      { do: 'dblclick', at: { x: 1, y: 2.5 } },
      { do: 'press', key: 'Enter' },
      { do: 'wait', text: '완료', gone: true },
      { do: 'expect', text: '3건' },
      { do: 'expect', rows: { min: 1 } },
      { do: 'expect', rows: { max: 0 }, target: 'table 결과' },
      { do: 'read' },
      { do: 'read', filter: '총' },
      { do: 'click', row: 1 },
      { do: 'dblclick', row: 2, target: 'link 1', table: 'table 결과', accept: true }
    ]
    expect(act(...steps)).toEqual({ ok: true, value: { name: 'act', steps } })
  })

  it('끝난 뒤 캡처할 요소를 받는다', () => {
    const steps = [{ do: 'read' }]
    expect(parseCall('act', { steps, shot: 'page' })).toEqual({ ok: true, value: { name: 'act', steps, shot: 'page' } })
    expect(parseCall('act', { steps, shot: true }).ok).toBe(false)
  })

  it('동작은 1개부터 30개까지 받는다', () => {
    const step = { do: 'press', key: 'Tab' }
    expect(act().ok).toBe(false)
    expect(act(...Array(30).fill(step)).ok).toBe(true)
    expect(act(...Array(31).fill(step)).ok).toBe(false)
  })

  it('틀린 동작은 번호와 함께 거부한다', () => {
    const good = { do: 'press', key: 'Tab' }
    const bad = [
      null,
      { do: 'drag', target: 'a' },
      { do: 'click' },
      { do: 'click', target: 'a', at: { x: 1, y: 1 } },
      { do: 'click', at: { x: '1', y: 1 } },
      { do: 'click', at: { x: NaN, y: 1 } },
      { do: 'click', target: 'a', accept: 'yes' },
      { do: 'fill', target: 'a' },
      { do: 'click', row: 0 },
      { do: 'fill', row: 2, target: 'textbox 수량', value: '5' },
      { do: 'expect', text: '가', table: 'table 결과' },
      { do: 'click', row: 1, at: { x: 1, y: 1 } },
      { do: 'click', target: 'a', table: 'b' },
      { do: 'read', filter: '' },
      { do: 'press', key: 'Control+W' },
      { do: 'wait', text: '' },
      { do: 'expect' },
      { do: 'expect', rows: {} },
      { do: 'expect', text: 'a', rows: { min: 1 } }
    ]
    for (const step of bad) {
      const parsed = act(good, step)
      expect(parsed.ok, JSON.stringify(step)).toBe(false)
      if (!parsed.ok) expect(parsed.reason).toContain('2번째')
    }
  })

  it('모르는 값은 버린다', () => {
    expect(act({ do: 'press', key: 'Tab', extra: 1 })).toEqual({
      ok: true,
      value: { name: 'act', steps: [{ do: 'press', key: 'Tab' }] }
    })
  })
})
