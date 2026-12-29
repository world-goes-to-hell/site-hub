import { expect, test } from 'vitest'
import { browserUserAgent } from './user-agent'

const START = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)'
const CHROME = `${START} Chrome/156.0.0.0 Safari/537.36`

test.each(['site-hub/0.3.1 ', 'Site.Hub/0.3.1 ', ''])('앱 이름(%s)과 Electron을 뺀다', (name) => {
  const full = `${START} ${name}Chrome/156.0.8078.159 Electron/45.8.2 Safari/537.36`
  expect(browserUserAgent(full)).toBe(CHROME)
})

test('이미 Chrome과 같거나 모르는 형식이면 그대로 둔다', () => {
  expect(browserUserAgent(CHROME)).toBe(CHROME)
  expect(browserUserAgent('other')).toBe('other')
})
