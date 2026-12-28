/** BrowserWindow에서 쓰는 부분. */
export interface ClosableWindow {
  on(event: 'close', listener: (event: { preventDefault(): void }) => void): unknown
  isDestroyed(): boolean
  close(): void
}

export interface ClosableViews {
  hasTabs(): boolean
  /** 탭마다 나가도 되는지 묻고 닫는다. 머무르기를 고르면 멈추고 false를 돌려준다. */
  closeAll(): Promise<boolean>
}

/** 앱 창을 닫기 전에 저장하지 않은 화면을 묻는다. 머무르기를 고르면 창을 닫지 않는다. */
export function askBeforeClose(
  window: ClosableWindow,
  views: ClosableViews,
  onCancelled: () => void
): void {
  let asking = false
  let confirmed = false
  const ask = async (): Promise<void> => {
    // 묻지 못하면 닫는다. 앱을 끝낼 수 없게 되면 안 된다.
    confirmed = await views.closeAll().catch(() => true)
    asking = false
    if (!confirmed) return onCancelled()
    if (!window.isDestroyed()) window.close()
  }
  window.on('close', (event) => {
    if (confirmed || (!asking && !views.hasTabs())) return
    event.preventDefault()
    if (asking) return
    asking = true
    void ask()
  })
}
