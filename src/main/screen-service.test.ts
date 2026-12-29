import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Screen, ScreenInput } from '../shared/screens'
import { testSite } from '../shared/test-site'
import type { Result } from '../shared/types'
import { createScreenService, type ScreenService } from './screen-service'

const site = testSite('a', 'https://ex.co.kr/main', { scope: '/main' })
const saved: Screen = { id: 's1', siteId: 'a', name: '목록', path: '/main/list?page=2' }

const store = {
  list: vi.fn<() => readonly Screen[]>(),
  save: vi.fn<(input: ScreenInput) => Promise<Result<Screen>>>(),
  remove: vi.fn<(id: string) => Promise<Result<null>>>()
}
const open = vi.fn<(siteId: string, url?: string) => Result<null>>()
const changed = vi.fn()
let tabs: { siteId: string | null; url: string; fromPopup: boolean }[]
let service: ScreenService

beforeEach(() => {
  tabs = []
  store.list.mockReset().mockReturnValue([saved])
  store.save.mockReset().mockResolvedValue({ ok: true, value: saved })
  store.remove.mockReset().mockResolvedValue({ ok: true, value: null })
  open.mockReset().mockReturnValue({ ok: true, value: null })
  changed.mockReset()
  service = createScreenService({ store, sites: () => [site], tabs: () => tabs, open, changed })
})

describe('save', () => {
  const input = { siteId: 'a', url: 'https://ex.co.kr/main/list?page=2', name: '목록' }

  test('경로는 main이 주소에서 계산한다', async () => {
    expect(await service.save(input)).toEqual({ ok: true, value: saved })
    expect(store.save).toHaveBeenCalledWith({ siteId: 'a', name: '목록', path: saved.path })
    expect(changed).toHaveBeenCalled()
  })

  test('그 사이트의 화면이 아니면 저장하지 않는다', async () => {
    const other = await service.save({ ...input, url: 'https://other.ex.co.kr/main' })
    expect(other.ok).toBe(false)
    expect((await service.save({ ...input, siteId: 'gone' })).ok).toBe(false)
    expect((await service.save({ siteId: 'a', url: input.url })).ok).toBe(false)
    expect((await service.save(null)).ok).toBe(false)
    expect(store.save).not.toHaveBeenCalled()
  })
})

describe('remove', () => {
  test('지운 뒤에 화면에 알린다', async () => {
    expect((await service.remove('s1')).ok).toBe(true)
    expect(store.remove).toHaveBeenCalledWith('s1')
    expect(changed).toHaveBeenCalled()
  })
})

describe('open', () => {
  const url = 'https://ex.co.kr/main/list?page=2'

  test('저장한 사이트의 지금 서버에서 그 경로를 연다', () => {
    expect(service.open('s1').ok).toBe(true)
    expect(open).toHaveBeenCalledWith('a', url)
  })

  test('사이트의 탭이 이미 그 화면이면 다시 불러오지 않는다', () => {
    tabs = [{ siteId: 'a', url, fromPopup: false }]
    service.open('s1')
    expect(open).toHaveBeenCalledWith('a', undefined)
  })

  test('세션 값이나 https 승격으로 글자만 다른 주소도 같은 화면이다', () => {
    tabs = [{ siteId: 'a', url: 'https://ex.co.kr/main/list;jsessionid=AB?page=2', fromPopup: false }]
    service.open('s1')
    expect(open).toHaveBeenCalledWith('a', undefined)
    const plain = testSite('a', 'http://ex.co.kr/main', { scope: '/main' })
    service = createScreenService({ store, sites: () => [plain], tabs: () => tabs, open, changed })
    tabs = [{ siteId: 'a', url, fromPopup: false }]
    service.open('s1')
    expect(open).toHaveBeenLastCalledWith('a', undefined)
  })

  test('새 창에서 옮겨 온 탭은 치지 않는다', () => {
    tabs = [{ siteId: 'a', url, fromPopup: true }]
    service.open('s1')
    expect(open).toHaveBeenCalledWith('a', url)
  })

  test('없는 바로 가기나 사이트면 열지 않는다', () => {
    expect(service.open('none').ok).toBe(false)
    store.list.mockReturnValue([{ ...saved, siteId: 'gone' }])
    expect(service.open('s1').ok).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })
})
