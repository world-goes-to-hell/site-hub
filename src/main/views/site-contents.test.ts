import type { WebContents } from 'electron'
import { describe, expect, test, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { rememberWebUrl, sitePreferences, watchContents, webUrlOf } from './site-contents'

vi.mock('electron', () => ({ BrowserWindow: {}, dialog: {} }))

const URL_A = 'https://ex.co.kr/a'

describe('webUrlOf', () => {
  test('웹 주소가 아니면 마지막 웹 주소다', () => {
    const contents = { mainFrame: { url: 'blob:https://ex.co.kr/1' } } as unknown as WebContents
    expect(webUrlOf(contents)).toBe('')
    rememberWebUrl(contents, URL_A)
    expect(webUrlOf(contents)).toBe(URL_A)
  })

  test('화면의 프로세스가 끝나 frame을 읽을 수 없어도 마지막 웹 주소를 돌려준다', () => {
    const contents = {
      get mainFrame(): never {
        throw new Error('Render frame was disposed before WebFrameMain could be accessed')
      }
    } as unknown as WebContents
    rememberWebUrl(contents, URL_A)
    expect(webUrlOf(contents)).toBe(URL_A)
  })
})

describe('sitePreferences', () => {
  test('AI 화면은 메모리에만 있는 자기 공간을 쓴다', () => {
    expect(sitePreferences('a', 'agent-1-a-none').partition).toBe('agent-1-a-none')
    expect(sitePreferences('a', 'tab-id').partition).toBe('persist:site-a')
  })
})

describe('watchContents', () => {
  test('나갈지 묻지 않기로 한 화면은 정해 둔 답을 쓴다', () => {
    const contents = new EventEmitter()
    const askLeave = vi.fn(() => false)
    const watcher = { askLeave } as unknown as Parameters<typeof watchContents>[1]
    watchContents(contents as unknown as WebContents, watcher)
    const preventDefault = vi.fn()
    contents.emit('will-prevent-unload', { preventDefault })
    expect(askLeave).toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
    askLeave.mockReturnValue(true)
    contents.emit('will-prevent-unload', { preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(1)
  })
})
