import type { AccountChoice, AppState, SavePrompt, TabState } from '../shared/ipc-shell'
import type { Screen } from '../shared/screens'
import type { SplitPair } from '../shared/split-view'
import type { Site } from '../shared/types'
import { tabUnread, unreadBySite, type SiteUnread } from '../shared/unread'

export interface AppStateSources {
  sites(): readonly Site[]
  tabs(): readonly TabState[]
  screens(): readonly Screen[]
  activeTabId(): string | null
  split(): SplitPair | null
  savePrompt(): SavePrompt | null
  accountChoice(): AccountChoice | null
  accountsId(): string | null
  chatSiteId(): string | null
  chatUnread(): SiteUnread | null
  icons(): Readonly<Record<string, string>>
  /** 상태가 바뀔 때마다 전체를 받는다. */
  publish(state: AppState): void
}

export interface AppStateHolder {
  snapshot(): AppState
  /** 사이트나 탭이 바뀐 뒤에 부른다. */
  changed(): void
  /** 앞서 보낸 일반 알림을 대신한다. 복구 알림은 그대로 둔다. */
  setNotice(notice: string): void
  /** 사용자가 동작했을 때 부른다. 복구 알림까지 모두 지운다. */
  clearNotices(): void
}

function unreadOf(sources: AppStateSources): Readonly<Record<string, number>> {
  const tabs = tabUnread(sources.tabs(), sources.sites())
  const chat = sources.chatUnread()
  return unreadBySite(chat ? [...tabs, chat] : tabs)
}

/** recoveryNotice는 저장 파일이 손상됐다는 알림이다. 페이지 오류 같은 다른 알림에 가려지면 안 된다. */
export function createAppState(
  sources: AppStateSources,
  recoveryNotice: string | null
): AppStateHolder {
  let recovery = recoveryNotice
  let notice: string | null = null

  const snapshot = (): AppState => ({
    sites: sources.sites(),
    tabs: sources.tabs(),
    screens: sources.screens(),
    activeTabId: sources.activeTabId(),
    split: sources.split(),
    savePrompt: sources.savePrompt(),
    accountChoice: sources.accountChoice(),
    accountsId: sources.accountsId(),
    chatSiteId: sources.chatSiteId(),
    unread: unreadOf(sources),
    icons: sources.icons(),
    notice: [recovery, notice].filter((text) => text !== null).join('\n') || null
  })
  const changed = (): void => sources.publish(snapshot())

  return {
    snapshot,
    changed,
    setNotice(next) {
      if (next === notice) return
      notice = next
      changed()
    },
    clearNotices() {
      if (recovery === null && notice === null) return
      recovery = null
      notice = null
      changed()
    }
  }
}
