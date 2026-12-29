import { beforeEach, describe, expect, test, vi } from 'vitest'
import { testSite } from '../shared/test-site'
import { createReportService, type ReportService, type ReportTab } from './report-service'

const site = testSite('a', 'https://ex.co.kr/main', {
  name: 'ERP',
  project: 'ATLAS',
  env: 'prod',
  scope: '/main'
})
const write = vi.fn<(text: string) => Promise<void>>()
const problems = vi.fn()
let tab: ReportTab | null
let service: ReportService

beforeEach(() => {
  tab = { siteId: 'a', url: 'https://ex.co.kr/main/list?user=hong', screenEnv: 'prod' }
  write.mockReset().mockResolvedValue(undefined)
  problems.mockReset().mockReturnValue({ errors: ['TypeError: x (app.js:1)'], requests: [] })
  service = createReportService({
    sites: () => [site],
    activeTab: () => tab,
    problems,
    write,
    version: () => '9.9.9',
    now: () => new Date(2026, 11, 29, 14, 5)
  })
})

const text = (): string => {
  const built = service.build()
  if (!built.ok) throw new Error(built.reason)
  return built.value
}

describe('build', () => {
  test('보고 있는 화면의 사이트, 환경, 주소, 오류를 가려 적는다', () => {
    const report = text()
    expect(report).toContain('사이트: ATLAS ERP (운영)')
    expect(report).toContain('주소: https://ex.co.kr/main/list?user=***')
    expect(report).toContain('시각: 2026-12-29 14:05')
    expect(report).toContain('앱: Site.Hub 9.9.9')
    expect(report).toContain('- TypeError: x (app.js:1)')
  })

  test('등록하지 않은 주소도 만든다', () => {
    tab = { siteId: null, url: 'https://other.ex.co.kr/', screenEnv: 'common' }
    expect(text()).toContain('사이트: 등록하지 않은 사이트 (공통)')
  })

  test('보고 있는 화면이 없으면 실패한다', () => {
    tab = null
    expect(service.build().ok).toBe(false)
  })
})

describe('copy', () => {
  test('사용자가 고친 글을 그대로 복사한다', async () => {
    expect(await service.copy('[오류 제보] 고친 글')).toEqual({ ok: true, value: true })
    expect(write).toHaveBeenCalledWith('[오류 제보] 고친 글')
  })

  test('글이 아니거나 너무 길면 복사하지 않는다', async () => {
    expect((await service.copy(3)).ok).toBe(false)
    expect((await service.copy('가'.repeat(100_001))).ok).toBe(false)
    expect((await service.copy('  ')).ok).toBe(false)
    expect(write).not.toHaveBeenCalled()
  })

  test('클립보드에 쓰지 못하면 이유를 돌려준다', async () => {
    write.mockRejectedValue(new Error('busy'))
    expect((await service.copy('글')).ok).toBe(false)
  })
})
