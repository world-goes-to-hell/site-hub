import type { WebContents } from 'electron'
import { describe, expect, test, vi } from 'vitest'
import { rememberWebUrl, webUrlOf } from './site-contents'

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
