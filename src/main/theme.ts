import { nativeTheme, type BrowserWindow } from 'electron'
import type { Theme } from '../shared/theme'

/** Windows가 그리는 창 버튼의 색. 바탕은 styles.css의 --strip과 맞춘다. */
export function titleBarColors(): { readonly color: string; readonly symbolColor: string } {
  return nativeTheme.shouldUseDarkColors
    ? { color: '#12161b', symbolColor: '#e4e8ee' }
    : { color: '#eceff3', symbolColor: '#182230' }
}

/** 앱 화면과, 어두운 화면을 갖춘 사이트에 함께 적용된다. */
export function applyTheme(theme: Theme): void {
  nativeTheme.themeSource = theme
}

/** 밝기가 바뀌면 창 버튼의 색도 바꾼다. Windows 설정을 따르는 동안에는 저절로 바뀔 수 있다. */
export function followTheme(window: BrowserWindow): void {
  const update = (): void => {
    if (!window.isDestroyed()) window.setTitleBarOverlay(titleBarColors())
  }
  nativeTheme.on('updated', update)
  window.once('closed', () => nativeTheme.off('updated', update))
}
