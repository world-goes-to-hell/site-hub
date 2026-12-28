import { describe, expect, test, vi } from 'vitest'
import { safeStorageCipher } from './crypto'

vi.mock('electron', () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (plain: string) => Buffer.from(`sealed:${plain}`),
    decryptStringAsync: async (data: Buffer) => ({
      shouldReEncrypt: true,
      result: data.toString().slice('sealed:'.length)
    })
  }
}))

describe('safeStorageCipher', () => {
  test('암호문은 base64로 주고받고 shouldReEncrypt를 stale로 돌려준다', async () => {
    const cipher = safeStorageCipher()
    expect(await cipher.isAvailable()).toBe(true)
    const data = await cipher.encrypt('비밀')
    expect(data).toBe(Buffer.from('sealed:비밀').toString('base64'))
    expect(await cipher.decrypt(data)).toEqual({ plain: '비밀', stale: true })
  })
})
