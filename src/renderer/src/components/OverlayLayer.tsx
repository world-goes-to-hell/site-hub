import type { TabState } from '../../../shared/ipc-shell'
import type { Screen } from '../../../shared/screens'
import type { SplitTarget } from '../../../shared/split-view'
import type { Site } from '../../../shared/types'
import type { Mark } from '../capture-model'
import type { ReportDraft } from '../report-draft'
import { webAccountSite } from '../../../shared/web-account'
import { projectNames } from '../home-model'
import type { SiteDraft } from '../site-form'
import { AccountDialog } from './AccountDialog'
import { DeleteDialog } from './DeleteDialog'
import { DownloadsDialog } from './DownloadsDialog'
import { NotificationsDialog } from './NotificationsDialog'
import { ImportDialog } from './ImportDialog'
import { PopupMenu, type PopupPosition } from './PopupMenu'
import { DevMenu } from './ProdBanner'
import { ScreenDialog } from './ScreenDialog'
import { SearchPalette } from './SearchPalette'
import { SettingsDialog } from './SettingsDialog'
import { SiteDialog } from './SiteDialog'
import type { MenuRequest } from './SiteEntry'
import { SiteMenu, type SiteMenuActions } from './SiteMenu'
import { CaptureDialog } from './CaptureDialog'
import { CounterpartDialog } from './CounterpartDialog'
import { SplitMenu } from './SplitMenu'

/** 사이트 화면 위에 뜨는 것. 한 번에 하나만 연다. */
export type Overlay =
  | { readonly kind: 'menu'; readonly request: MenuRequest }
  /** draft는 새 사이트를 추가할 때 미리 채울 값이다. */
  | { readonly kind: 'form'; readonly site: Site | null; readonly draft?: SiteDraft }
  | { readonly kind: 'import' }
  | { readonly kind: 'settings' }
  | { readonly kind: 'downloads' }
  | { readonly kind: 'notifications' }
  | { readonly kind: 'delete'; readonly site: Site }
  | { readonly kind: 'accounts'; readonly siteId: string }
  | { readonly kind: 'search'; readonly query: string }
  /** 보던 화면의 바로 가기를 저장하거나 고친다. */
  | {
      readonly kind: 'screen'
      readonly siteId: string
      readonly url: string
      readonly title: string
      readonly saved?: Screen
    }
  | { readonly kind: 'screen-menu'; readonly screenId: string; readonly position: PopupPosition }
  /** report가 있으면 오류 제보로 연 것이다. */
  | {
      readonly kind: 'capture'
      readonly source?: string
      readonly report?: string
      readonly resumed?: boolean
      readonly earlier?: boolean
      readonly marks?: readonly Mark[]
    }
  | { readonly kind: 'split-menu'; readonly tabId: string; readonly position: PopupPosition }
  | {
      readonly kind: 'dev-menu' | 'prod-menu'
      readonly siteIds: readonly string[]
      readonly position: PopupPosition
    }
  /** 운영에서 열기 전에 묻는다. url은 보여 주고 확인받는 주소다. */
  | {
      readonly kind: 'open-prod'
      readonly tabId: string
      readonly siteId: string
      readonly url: string
    }

/** 검색 창과 개발 사이트 목록에서 여는 동작. 열기 전에 창을 닫는다. */
export interface OpenActions {
  site(siteId: string): void
  /** 저장한 화면 바로 가기를 연다. */
  screen(screenId: string): void
  removeScreen(screenId: string): void
  /** 운영 화면에서 보던 곳을 개발에서 연다. */
  dev(siteId: string): void
  /** 개발 화면에서 보던 곳을 운영에서 연다. 주소를 보여 주고 묻는다. */
  prod(siteId: string): void
  confirmProd(tabId: string, siteId: string, url: string): void
  address(text: string): void
  /** 보고 있는 탭 옆에 놓는다. */
  split(target: SplitTarget): void
}

interface OverlayLayerProps {
  readonly overlay: Overlay
  readonly sites: readonly Site[]
  readonly tabs: readonly TabState[]
  readonly screens: readonly Screen[]
  readonly chatSiteId: string | null
  readonly menuActions: SiteMenuActions
  readonly openActions: OpenActions
  /** 사이트 추가 창이나 설정 창에서 북마크 가져오기 창으로 바꾼다. */
  onImport(): void
  /** 닫은 뒤에 이어 쓸 오류 제보. */
  onDraft(draft: ReportDraft | null): void
  onRestartReport(): void
  onClose(): void
}

export function OverlayLayer(props: OverlayLayerProps) {
  const { overlay, sites, tabs, chatSiteId, menuActions, openActions, onImport, onClose } = props
  const { screens, onDraft, onRestartReport } = props
  const siteOf = (id: string): Site | undefined => sites.find((site) => site.id === id)
  switch (overlay.kind) {
    case 'menu':
      return <SiteMenu request={overlay.request} actions={menuActions} onClose={onClose} />
    case 'form': {
      const groups = projectNames(sites)
      return (
        <SiteDialog
          site={overlay.site}
          draft={overlay.draft}
          groups={groups}
          onClose={onClose}
          onImport={onImport}
        />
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
      const site = siteOf(overlay.siteId) ?? webAccountSite(overlay.siteId)
      return site ? <AccountDialog key={site.id} site={site} onClose={onClose} /> : null
    }
    case 'search':
      return (
        <SearchPalette
          sites={sites}
          screens={screens}
          initialQuery={overlay.query}
          onOpenSite={(site) => openActions.site(site.id)}
          onOpenScreen={openActions.screen}
          onOpenAddress={openActions.address}
          onClose={onClose}
        />
      )
    case 'screen': {
      const site = siteOf(overlay.siteId)
      return site ? <ScreenDialog {...overlay} site={site} onClose={onClose} /> : null
    }
    case 'screen-menu': {
      const items = [
        {
          key: 'remove',
          label: '바로 가기 삭제',
          run: () => openActions.removeScreen(overlay.screenId),
          danger: true
        }
      ]
      return (
        <PopupMenu
          label="화면 바로 가기"
          position={overlay.position}
          items={items}
          onClose={onClose}
        />
      )
    }
    case 'capture':
      return (
        <CaptureDialog
          source={overlay.source}
          report={overlay.report}
          resumed={overlay.resumed}
          earlier={overlay.earlier}
          initialMarks={overlay.marks}
          onDraft={onDraft}
          onRestart={onRestartReport}
          onClose={onClose}
        />
      )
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
    case 'prod-menu': {
      const isDev = overlay.kind === 'dev-menu'
      return (
        <DevMenu
          label={isDev ? '개발 사이트 선택' : '운영 사이트 선택'}
          siteIds={overlay.siteIds}
          sites={sites}
          position={overlay.position}
          onOpen={isDev ? openActions.dev : openActions.prod}
          onClose={onClose}
        />
      )
    }
    case 'open-prod': {
      const site = siteOf(overlay.siteId)
      const { tabId, siteId, url } = overlay
      return site ? (
        <CounterpartDialog
          site={site}
          url={url}
          onConfirm={() => openActions.confirmProd(tabId, siteId, url)}
          onClose={onClose}
        />
      ) : null
    }
  }
}
