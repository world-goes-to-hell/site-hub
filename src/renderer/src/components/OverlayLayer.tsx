import type { TabState } from '../../../shared/ipc-shell'
import type { SplitTarget } from '../../../shared/split-view'
import type { Site } from '../../../shared/types'
import { projectNames } from '../home-model'
import { AccountDialog } from './AccountDialog'
import { DeleteDialog } from './DeleteDialog'
import { DownloadsDialog } from './DownloadsDialog'
import { NotificationsDialog } from './NotificationsDialog'
import { ImportDialog } from './ImportDialog'
import type { PopupPosition } from './PopupMenu'
import { DevMenu } from './ProdBanner'
import { SearchPalette } from './SearchPalette'
import { SettingsDialog } from './SettingsDialog'
import { SiteDialog } from './SiteDialog'
import type { MenuRequest } from './SiteEntry'
import { SiteMenu, type SiteMenuActions } from './SiteMenu'
import { CaptureDialog } from './CaptureDialog'
import { SplitMenu } from './SplitMenu'

/** 사이트 화면 위에 뜨는 것. 한 번에 하나만 연다. */
export type Overlay =
  | { readonly kind: 'menu'; readonly request: MenuRequest }
  | { readonly kind: 'form'; readonly site: Site | null }
  | { readonly kind: 'import' }
  | { readonly kind: 'settings' }
  | { readonly kind: 'downloads' }
  | { readonly kind: 'notifications' }
  | { readonly kind: 'delete'; readonly site: Site }
  | { readonly kind: 'accounts'; readonly siteId: string }
  | { readonly kind: 'search'; readonly query: string }
  | { readonly kind: 'capture'; readonly source: string }
  | { readonly kind: 'split-menu'; readonly tabId: string; readonly position: PopupPosition }
  | {
      readonly kind: 'dev-menu'
      readonly siteIds: readonly string[]
      readonly position: PopupPosition
    }

/** 검색 창과 개발 사이트 목록에서 여는 동작. 열기 전에 창을 닫는다. */
export interface OpenActions {
  site(siteId: string): void
  /** 운영 화면에서 개발 화면으로 간다. */
  dev(siteId: string): void
  address(text: string): void
  /** 보고 있는 탭 옆에 놓는다. */
  split(target: SplitTarget): void
}

interface OverlayLayerProps {
  readonly overlay: Overlay
  readonly sites: readonly Site[]
  readonly tabs: readonly TabState[]
  readonly chatSiteId: string | null
  readonly menuActions: SiteMenuActions
  readonly openActions: OpenActions
  /** 사이트 추가 창이나 설정 창에서 북마크 가져오기 창으로 바꾼다. */
  onImport(): void
  onClose(): void
}

export function OverlayLayer(props: OverlayLayerProps) {
  const { overlay, sites, tabs, chatSiteId, menuActions, openActions, onImport, onClose } = props
  const siteOf = (id: string): Site | undefined => sites.find((site) => site.id === id)
  switch (overlay.kind) {
    case 'menu':
      return <SiteMenu request={overlay.request} actions={menuActions} onClose={onClose} />
    case 'form': {
      const groups = projectNames(sites)
      return (
        <SiteDialog site={overlay.site} groups={groups} onClose={onClose} onImport={onImport} />
      )
    }
    case 'import':
      return <ImportDialog groups={projectNames(sites)} onClose={onClose} />
    case 'settings':
      return (
        <SettingsDialog
          sites={sites}
          chatSiteId={chatSiteId}
          onClose={onClose}
          onImport={onImport}
        />
      )
    case 'notifications':
      return <NotificationsDialog sites={sites} onOpen={openActions.site} onClose={onClose} />
    case 'downloads':
      return <DownloadsDialog onClose={onClose} />
    case 'delete':
      return <DeleteDialog site={overlay.site} onClose={onClose} />
    case 'accounts': {
      const site = siteOf(overlay.siteId)
      return site ? <AccountDialog key={site.id} site={site} onClose={onClose} /> : null
    }
    case 'search':
      return (
        <SearchPalette
          sites={sites}
          initialQuery={overlay.query}
          onOpenSite={(site) => openActions.site(site.id)}
          onOpenAddress={openActions.address}
          onClose={onClose}
        />
      )
    case 'capture':
      return <CaptureDialog source={overlay.source} onClose={onClose} />
    case 'split-menu': {
      const tab = tabs.find(({ id }) => id === overlay.tabId)
      return tab ? (
        <SplitMenu
          tab={tab}
          tabs={tabs}
          sites={sites}
          position={overlay.position}
          onChoose={openActions.split}
          onClose={onClose}
        />
      ) : null
    }
    case 'dev-menu':
      return (
        <DevMenu
          siteIds={overlay.siteIds}
          sites={sites}
          position={overlay.position}
          onOpen={openActions.dev}
          onClose={onClose}
        />
      )
  }
}
