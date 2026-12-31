import { describe, expect, it, vi } from 'vitest'
import { testSite } from '../../shared/test-site'
import type { SiteContents } from '../autofill/controller'
import type { AgentScreen, ScreenOptions } from './agent-screen'
import { createAgentService, type AgentServiceDeps } from './agent-service'

const dev = testSite('dev', 'https://ex.co.kr/dev', { env: 'dev', name: '개발 사이트', project: 'ATLAS' })
const prod = testSite('prod', 'https://ex.co.kr/prod', { env: 'prod', name: '운영 사이트' })
const wiki = testSite('wiki', 'https://wiki.ex.co.kr/', { env: 'common', name: '위키' })

const account = (id: string, label: string) => ({ id, siteId: 'dev', label, username: `user-${id}` })

function setup(overrides: Partial<AgentServiceDeps> = {}) {
  const made: { options: ScreenOptions; screen: AgentScreen }[] = []
  const createScreen = vi.fn((options: ScreenOptions): AgentScreen => {
    const contents = { id: made.length } as unknown as SiteContents
    const screen: AgentScreen = {
      contents,
      load: vi.fn(async () => '요소 목록'),
      read: vi.fn(async () => '읽은 목록'),
      act: vi.fn(async () => ({ text: '실행 결과' })),
      shot: vi.fn(async () => ({ image: 'jpeg' })),
      update: vi.fn(),
      close: vi.fn(async () => undefined)
    }
    made.push({ options, screen })
    return screen
  })
  const service = createAgentService({
    sites: () => [dev, prod, wiki],
    accounts: () => [],
    createScreen,
    onChange: vi.fn(),
    ...overrides
  })
  service.setEnabled(true)
  return { service, made, createScreen }
}

const textOf = (result: object): string => ('text' in result ? String(result.text) : '')

describe('createAgentService', () => {
  it('열 수 있는 사이트와 계정의 표시 이름만 알려 준다', async () => {
    const { service } = setup({ accounts: (id) => (id === 'dev' ? [account('1', '관리자')] : []) })
    const text = textOf(await service.call('a', 'sites', {}))
    expect(text).toContain('dev | 개발 사이트 | ATLAS | 개발 | 계정: 관리자')
    expect(text).toContain('prod | 운영 사이트')
    expect(text).not.toContain('위키')
    expect(text).not.toContain('user-1')
  })

  it('꺼져 있으면 모든 요청을 거부한다', async () => {
    const { service, createScreen } = setup()
    service.setEnabled(false)
    expect(textOf(await service.call('a', 'open', { site: 'dev' }))).toContain('AI 조작 허용')
    expect(createScreen).not.toHaveBeenCalled()
  })

  it('사이트를 열고 읽고 실행하고 캡처한다', async () => {
    const { service, made } = setup()
    expect(await service.call('a', 'open', { site: 'dev', path: '/dev/list' })).toEqual({ text: '요소 목록' })
    const { screen, options } = made[0]
    expect(screen.load).toHaveBeenCalledWith('https://ex.co.kr/dev/list')
    expect(options.partition).toMatch(/^agent-.+-dev-/)
    expect(await service.call('a', 'read', { filter: '가' })).toEqual({ text: '읽은 목록' })
    expect(screen.read).toHaveBeenCalledWith('가')
    await service.call('a', 'act', { steps: [{ do: 'press', key: 'Tab' }] })
    expect(screen.act).toHaveBeenCalled()
    expect(await service.call('a', 'shot', {})).toEqual({ image: 'jpeg' })
  })

  it('모르는 사이트이면 열 수 있는 목록을 함께 준다', async () => {
    const { service, createScreen } = setup()
    const text = textOf(await service.call('a', 'open', { site: '없는 이름' }))
    expect(text).toContain('dev | 개발 사이트')
    expect(text).not.toContain('위키')
    expect(createScreen).not.toHaveBeenCalled()
  })

  it('함께 캡처할 요소를 전한다', async () => {
    const { service, made } = setup()
    await service.call('a', 'open', { site: '개발 사이트' })
    await service.call('a', 'act', { steps: [{ do: 'press', key: 'Tab' }], shot: 'page' })
    expect(made[0].screen.act).toHaveBeenCalledWith([{ do: 'press', key: 'Tab' }], expect.anything(), 'page')
  })

  it('열지 않고 읽거나, 값이 틀리면 이유를 알린다', async () => {
    const { service } = setup()
    expect(textOf(await service.call('a', 'read', {}))).toContain('open')
    expect(textOf(await service.call('a', 'act', { steps: [] }))).toContain('steps')
  })

  it('운영은 등록한 주소만 열고, 공통과 모르는 사이트는 열지 않는다', async () => {
    const { service, createScreen, made } = setup()
    expect(textOf(await service.call('a', 'open', { site: 'prod', path: '/prod/a' }))).toContain('운영')
    expect(textOf(await service.call('a', 'open', { site: 'wiki' }))).toContain('열 수 없')
    expect(textOf(await service.call('a', 'open', { site: 'none' }))).toContain('열 수 없')
    expect(createScreen).not.toHaveBeenCalled()
    await service.call('a', 'open', { site: 'prod' })
    expect(made[0].screen.load).toHaveBeenCalledWith('https://ex.co.kr/prod')
  })

  it('개발 사이트의 경로로 다른 사이트를 열지 않는다', async () => {
    const { service, createScreen } = setup()
    for (const path of ['/prod/a', '/main', '/dev/../prod', '/dev/..;/prod']) {
      expect(textOf(await service.call('a', 'open', { site: 'dev', path }))).toContain('개발 사이트')
    }
    expect(createScreen).not.toHaveBeenCalled()
  })

  it('계정이 여럿이면 표시 이름으로 고르게 하고, 하나면 그것을 쓴다', async () => {
    const accounts = [account('1', '관리자'), account('2', '일반')]
    const { service, made, createScreen } = setup({ accounts: () => accounts })
    const text = textOf(await service.call('a', 'open', { site: 'dev' }))
    expect(text).toContain('관리자, 일반')
    expect(text).not.toContain('user-')
    expect(createScreen).not.toHaveBeenCalled()
    await service.call('a', 'open', { site: 'dev', account: '일반' })
    expect(made[0].options.accountId).toBe('2')
    const single = setup({ accounts: () => [accounts[0]] })
    await single.service.call('a', 'open', { site: 'dev' })
    expect(single.made[0].options.accountId).toBe('1')
  })

  it('중지하면 모든 연결과 새 연결의 요청을 거부하고, 다시 허용하면 풀린다', async () => {
    const { service, made } = setup()
    await service.call('a', 'open', { site: 'dev' })
    await service.call('b', 'open', { site: 'dev' })
    made[0].options.onStop()
    for (const id of ['a', 'b', 'c']) {
      expect(textOf(await service.call(id, 'read', {}))).toContain('중지')
    }
    service.disconnect('a')
    expect(textOf(await service.call('a', 'open', { site: 'dev' }))).toContain('중지')
    expect(service.status().stopped).toBe(true)
    service.resume()
    expect(await service.call('b', 'read', {})).toEqual({ text: '읽은 목록' })
  })

  it('실행하는 중에 중지하면 동작이 바로 알 수 있다', async () => {
    const { service, made } = setup()
    await service.call('a', 'open', { site: 'dev' })
    expect(made[0].options.isStopped()).toBe(false)
    service.stop()
    expect(made[0].options.isStopped()).toBe(true)
  })

  it('기능을 끄면 실행 중인 동작도 멈추고 창을 닫는다', async () => {
    const { service, made } = setup()
    await service.call('a', 'open', { site: 'dev' })
    service.setEnabled(false)
    expect(made[0].options.isStopped()).toBe(true)
    expect(made[0].screen.close).toHaveBeenCalled()
  })

  it('연결은 3개까지 받고, 끊기면 창을 닫는다', async () => {
    const { service, made } = setup()
    for (const id of ['a', 'b', 'c']) await service.call(id, 'open', { site: 'dev' })
    expect(textOf(await service.call('d', 'open', { site: 'dev' }))).toContain('3개')
    service.disconnect('a')
    expect(made[0].screen.close).toHaveBeenCalled()
    expect(service.tabOf(made[0].screen.contents)).toBeNull()
    expect(await service.call('d', 'open', { site: 'dev' })).toEqual({ text: '요소 목록' })
  })

  it('여는 중에 연결이 끊기면 만든 창을 닫는다', async () => {
    let finish = (): void => undefined
    const { service, made } = setup()
    const opening = service.call('a', 'open', { site: 'dev' })
    await vi.waitFor(() => expect(made).toHaveLength(1))
    vi.mocked(made[0].screen.load).mockImplementation(() => new Promise((done) => (finish = () => done('x'))))
    service.disconnect('a')
    finish()
    await opening
    expect(made[0].screen.close).toHaveBeenCalled()
    expect(service.status().connections).toBe(0)
  })

  it('연결이 끊긴 뒤에는 기다리던 요청을 실행하지 않는다', async () => {
    const { service, made } = setup()
    await service.call('a', 'open', { site: 'dev' })
    let finish = (): void => undefined
    vi.mocked(made[0].screen.act).mockImplementation(() => new Promise((done) => (finish = () => done({ text: '' }))))
    const running = service.call('a', 'act', { steps: [{ do: 'press', key: 'Tab' }] })
    const waiting = service.call('a', 'open', { site: 'prod' })
    await vi.waitFor(() => expect(made[0].screen.act).toHaveBeenCalled())
    service.disconnect('a')
    finish()
    await Promise.all([running, waiting])
    expect(made).toHaveLength(1)
    expect(service.status().connections).toBe(0)
  })

  it('취소한 요청과, 중지했다가 바로 푼 요청은 남은 동작을 실행하지 않는다', async () => {
    const { service, made } = setup()
    await service.call('a', 'open', { site: 'dev' })
    const signals: AbortSignal[] = []
    vi.mocked(made[0].screen.act).mockImplementation(async (_steps, signal) => {
      signals.push(signal)
      return { text: '' }
    })
    const steps = [{ do: 'press', key: 'Tab' }]
    const cancel = new AbortController()
    await service.call('a', 'act', { steps }, cancel.signal)
    expect(signals[0].aborted).toBe(false)
    cancel.abort()
    expect(signals[0].aborted).toBe(true)
    await service.call('a', 'act', { steps })
    service.stop()
    service.resume()
    expect(signals[1].aborted).toBe(true)
  })

  it('운영에는 저장한 계정을 채우지 않는다', async () => {
    const { service, made } = setup({ accounts: () => [account('1', '관리자')] })
    expect(textOf(await service.call('a', 'open', { site: 'prod', account: '관리자' }))).toContain('직접 로그인')
    await service.call('a', 'open', { site: 'prod' })
    expect(made[0].options.accountId).toBeNull()
  })

  it('한 연결의 요청은 차례로 처리한다', async () => {
    const { service, made } = setup()
    await service.call('a', 'open', { site: 'dev' })
    const order: string[] = []
    vi.mocked(made[0].screen.act).mockImplementation(async () => {
      order.push('act 시작')
      await new Promise((done) => setTimeout(done, 10))
      order.push('act 끝')
      return { text: '' }
    })
    vi.mocked(made[0].screen.read).mockImplementation(async () => {
      order.push('read')
      return ''
    })
    await Promise.all([
      service.call('a', 'act', { steps: [{ do: 'press', key: 'Tab' }] }),
      service.call('a', 'read', {})
    ])
    expect(order).toEqual(['act 시작', 'act 끝', 'read'])
  })

  it('화면에서 난 오류도 답으로 돌려준다', async () => {
    const { service, made } = setup()
    await service.call('a', 'open', { site: 'dev' })
    vi.mocked(made[0].screen.read).mockRejectedValue(new Error('끊어졌습니다. token=abc123'))
    const text = textOf(await service.call('a', 'read', {}))
    expect(text).toContain('끊어졌습니다.')
    expect(text).not.toContain('abc123')
  })

  it('자동 입력에 필요한 정보를 주고, 저장 제안은 띄우지 않게 한다', async () => {
    const { service, made } = setup({ accounts: () => [account('1', '관리자')] })
    await service.call('a', 'open', { site: 'dev' })
    expect(service.tabOf(made[0].screen.contents)).toMatchObject({
      siteId: 'dev',
      accountId: '1',
      fillOnly: true
    })
    expect(service.tabOf({} as SiteContents)).toBeNull()
  })

  it('사이트나 계정을 지우면 창을 닫는다', async () => {
    let sites = [dev]
    const { service, made } = setup({ sites: () => sites })
    await service.call('a', 'open', { site: 'dev' })
    service.sync()
    expect(made[0].screen.close).not.toHaveBeenCalled()
    sites = []
    service.sync()
    expect(made[0].screen.close).toHaveBeenCalled()
  })
})
