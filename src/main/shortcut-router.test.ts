import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createShortcutRouter } from './shortcut-router'

const views = {
  isOverlayOpen: vi.fn<() => boolean>(),
  activeTabId: vi.fn<() => string | null>(),
  reopen: vi.fn(),
  close: vi.fn(() => Promise.resolve(true)),
  navigate: vi.fn(),
  moveTab: vi.fn()
}
const window = { close: vi.fn(), toggleFullScreen: vi.fn() }
const forward = vi.fn()
const clearNotices = vi.fn()
const run = createShortcutRouter({ views, window, forward, clearNotices })

beforeEach(() => {
  vi.clearAllMocks()
  views.isOverlayOpen.mockReturnValue(false)
  views.activeTabId.mockReturnValue('t1')
})

describe('createShortcutRouter', () => {
  test('페이지 명령은 보고 있는 탭에 한다', () => {
    run('print')
    run('back')
    expect(views.navigate.mock.calls).toEqual([['print'], ['back']])
    expect(forward).not.toHaveBeenCalled()
  })

  test('탭 닫기, 다시 열기, 옮기기를 한다', () => {
    run('close-tab')
    run('reopen-tab')
    run('move-tab-left')
    run('move-tab-right')
    expect(views.close).toHaveBeenCalledWith('t1')
    expect(views.reopen).toHaveBeenCalledTimes(1)
    expect(views.moveTab.mock.calls).toEqual([[-1], [1]])
  })

  test('탭을 고르는 일과 앱 화면의 창은 앱 화면에 넘긴다', () => {
    for (const name of ['new-tab', 'next-tab', 'tab-3', 'last-tab', 'focus-address', 'downloads', 'toggle-sidebar'] as const) {
      run(name)
    }
    expect(forward).toHaveBeenCalledTimes(7)
    expect(views.navigate).not.toHaveBeenCalled()
  })

  test('홈에서는 탭이 있어야 하는 동작을 하지 않는다', () => {
    views.activeTabId.mockReturnValue(null)
    for (const name of ['find', 'find-next', 'capture', 'bookmark', 'home', 'print', 'move-tab-left'] as const) {
      run(name)
    }
    expect(forward).not.toHaveBeenCalled()
    expect(views.navigate).not.toHaveBeenCalled()
    expect(views.moveTab).not.toHaveBeenCalled()
    run('next-tab')
    run('close-tab')
    expect(forward.mock.calls).toEqual([['next-tab'], ['close-tab']])
  })

  test('창이나 메뉴가 열려 있으면 검색, 창 닫기, 전체 화면만 한다', () => {
    views.isOverlayOpen.mockReturnValue(true)
    for (const name of ['new-tab', 'close-tab', 'print', 'downloads'] as const) run(name)
    expect(forward).not.toHaveBeenCalled()
    expect(views.navigate).not.toHaveBeenCalled()
    run('search')
    run('close-window')
    run('fullscreen')
    expect(forward.mock.calls).toEqual([['search']])
    expect(window.close).toHaveBeenCalledTimes(1)
    expect(window.toggleFullScreen).toHaveBeenCalledTimes(1)
  })

  test('불러오기를 멈출 때는 알림을 지우지 않는다', () => {
    run('stop')
    expect(clearNotices).not.toHaveBeenCalled()
    run('reload')
    expect(clearNotices).toHaveBeenCalledTimes(1)
  })
})
