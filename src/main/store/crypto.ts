import { safeStorage } from 'electron'

export interface Cipher {
  isAvailable(): Promise<boolean>
  /** 암호문은 base64 문자열이다. */
  encrypt(plain: string): Promise<string>
  /** stale이면 키가 바뀐 것이므로 다시 암호화해 저장해야 한다. */
  decrypt(data: string): Promise<{ plain: string; stale: boolean }>
}

export function safeStorageCipher(): Cipher {
  return {
    isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
    async encrypt(plain) {
      return (await safeStorage.encryptStringAsync(plain)).toString('base64')
    },
    async decrypt(data) {
      const decrypted = await safeStorage.decryptStringAsync(Buffer.from(data, 'base64'))
      return { plain: decrypted.result, stale: decrypted.shouldReEncrypt }
    }
  }
}
