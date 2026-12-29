import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { describe, expect, test, vi } from 'vitest'
import { closeSourceWindows, showSource, suggestedFileName } from './page-files'

const opened = vi.hoisted(() => [] as { destroy(): void }[])

vi.mock('electron', () => ({
  dialog: {},
  BrowserWindow: class {
    readonly webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() })
    private readonly events = new EventEmitter()
    readonly destroy = vi.fn(() => void this.events.emit('closed'))
    constructor() {
      opened.push(this)
    }
    once(name: string, listener: () => void): void {
      this.events.once(name, listener)
    }
    loadURL(): Promise<void> {
      return Promise.resolve()
    }
  }
}))

describe('closeSourceWindows', () => {
  test('앱 창을 닫을 때 남은 소스 창을 닫는다', () => {
    const contents = { session: {} } as unknown as WebContents
    showSource(contents, 'https://www.example.co.kr/', vi.fn())
    showSource(contents, 'https://www.example.co.kr/2', vi.fn())
    opened[0].destroy()
    closeSourceWindows()
    expect(opened.map((window) => vi.mocked(window.destroy).mock.calls.length)).toEqual([1, 1])
  })
})

describe('suggestedFileName', () => {
  test('제목을 파일 이름으로 쓰고, 파일에 쓸 수 없는 글자는 뺀다', () => {
    expect(suggestedFileName('받은 편지함 (3) / 메일: "안내"')).toBe('받은 편지함 (3) 메일 안내.html')
  })

  test('제목이 비거나 점만 있으면 정해 둔 이름을 쓴다', () => {
    expect(['', '  ', '..', '???'].map(suggestedFileName)).toEqual(Array(4).fill('page.html'))
  })

  test('긴 제목은 자르고, Windows가 예약한 이름은 피한다', () => {
    expect(suggestedFileName('가'.repeat(300))).toBe(`${'가'.repeat(100)}.html`)
    expect(suggestedFileName('CON')).toBe('page.html')
  })
})
