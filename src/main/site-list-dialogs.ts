import { dialog, type BrowserWindow } from 'electron'

const FILTERS = [{ name: '사이트 목록', extensions: ['json'] }]

/** 사이트 목록 파일을 고르는 창. 취소하면 null이다. */
export function siteListDialogs(window: BrowserWindow) {
  return {
    async askSavePath(): Promise<string | null> {
      const options = { title: '사이트 목록 내보내기', defaultPath: 'site-hub-sites.json' }
      const picked = await dialog.showSaveDialog(window, { ...options, filters: FILTERS })
      return picked.canceled || !picked.filePath ? null : picked.filePath
    },
    async askOpenPath(): Promise<string | null> {
      const options = { title: '사이트 목록 가져오기', properties: ['openFile' as const] }
      const picked = await dialog.showOpenDialog(window, { ...options, filters: FILTERS })
      return picked.canceled ? null : (picked.filePaths[0] ?? null)
    }
  }
}
