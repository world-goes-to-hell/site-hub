import { app, type WebContents } from 'electron'
import type { Site } from '../../shared/types'
import type { IconStore } from '../store/icon-store'
import { firstIcon, keepFavicon, MAX_ICON_BYTES, readLimited } from './favicons'
import { webUrlOf } from './site-contents'

const TIMEOUT_MS = 5000

export interface FaviconWatchDeps {
  readonly icons: IconStore
  sites(): readonly Site[]
  /** 사이트 화면이 아니면 null. */
  siteOf(contents: WebContents): string | null
  changed(): void
  /** 등록하지 않은 화면의 아이콘. 저장하지 않고 임시 탭에만 보인다. */
  keepForTab(contents: WebContents, pageUrl: string, icon: string): void
}

async function downloadWith(contents: WebContents, url: string): Promise<Uint8Array> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const response = await contents.session.fetch(url, { signal })
  if (!response.ok || !response.body) throw new Error(`아이콘을 받지 못했습니다: ${response.status}`)
  return readLimited(response.body, MAX_ICON_BYTES)
}

/** 탭, 팝업, 빠른 채팅의 화면이 알리는 아이콘을 저장한다. 화면을 만들기 전에 건다. */
export function watchFavicons(deps: FaviconWatchDeps): void {
  const { icons, sites, siteOf, changed, keepForTab } = deps
  const save = async (site: Site, icon: string): Promise<void> => {
    const known = sites().map(({ id }) => id)
    if (await icons.set(site, icon, known)) changed()
  }
  app.on('web-contents-created', (_event, contents) => {
    let latest = 0
    contents.on('page-favicon-updated', (_updated, urls) => {
      const turn = (latest += 1)
      // 늦게 끝난 앞선 요청이 새 아이콘을 덮지 않게 한다.
      const saveLatest = async (site: Site, icon: string): Promise<void> => {
        if (turn === latest) await save(site, icon)
      }
      const download = (url: string): Promise<Uint8Array> => downloadWith(contents, url)
      const source = { siteId: siteOf(contents), pageUrl: webUrlOf(contents), download }
      if (source.siteId !== null) {
        void keepFavicon({ sites, save: saveLatest }, source, urls)
        return
      }
      void firstIcon(download, urls).then((icon) => {
        if (icon && turn === latest) keepForTab(contents, source.pageUrl, icon)
      })
    })
  })
}
