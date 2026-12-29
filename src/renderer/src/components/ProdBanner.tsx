import type { MouseEvent } from 'react'
import type { TabState } from '../../../shared/ipc-shell'
import {
  findDevCounterpart,
  findProdCounterpart,
  type DevCounterpart
} from '../../../shared/site-rules'
import type { Env, Site } from '../../../shared/types'
import { matchSite } from '../../../shared/url-match'
import { siteFullName } from './labels'
import { PopupMenu, type PopupPosition } from './PopupMenu'

interface ProdBannerProps {
  readonly tab: TabState
  readonly sites: readonly Site[]
  onOpen(siteId: string): void
  onChoose(siteIds: readonly string[], position: PopupPosition): void
  /** 개발 화면을 옆에 놓는다. */
  onSplit(siteId: string): void
}

/**
 * 지금 보는 주소의 사이트를 기준으로 한다. 개발 탭에서 운영 주소로 간 경우에도 돌아갈 수 있다.
 * 운영 사이트 안에 따로 등록한 공통 항목이면 탭의 사이트를 기준으로 한다.
 */
function shownSiteId({ url, siteId }: TabState, sites: readonly Site[], env: Env): string | null {
  const matched = matchSite(url, sites, siteId ?? undefined)
  return matched?.env === env ? matched.id : siteId
}

function devCounterpart(tab: TabState, sites: readonly Site[]): DevCounterpart {
  const current = shownSiteId(tab, sites, 'prod')
  return current === null ? { kind: 'none' } : findDevCounterpart(current, sites)
}

/** 개발 화면을 보는 동안 주소 줄에서 열 수 있는 운영 사이트. */
export function prodCounterpart(tab: TabState, sites: readonly Site[]): DevCounterpart {
  const current = tab.screenEnv === 'dev' ? shownSiteId(tab, sites, 'dev') : null
  return current === null ? { kind: 'none' } : findProdCounterpart(current, sites)
}

/** 운영 화면 위의 경고 띠. */
export function ProdBanner({ tab, sites, onOpen, onChoose, onSplit }: ProdBannerProps) {
  const target = devCounterpart(tab, sites)
  const switchToDev = (event: MouseEvent<HTMLElement>): void => {
    if (target.kind === 'one') return onOpen(target.siteId)
    if (target.kind === 'none') return
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    onChoose(target.siteIds, { x: left, y: bottom + 4 })
  }
  return (
    <section className="prod-banner" aria-label="운영 환경 경고">
      <p>운영 환경입니다. 데이터 변경에 주의하세요.</p>
      {target.kind === 'one' && (
        <button type="button" onClick={() => onSplit(target.siteId)}>
          개발과 나란히 보기
        </button>
      )}
      {target.kind !== 'none' && (
        <button
          type="button"
          aria-haspopup={target.kind === 'list' ? 'menu' : undefined}
          onClick={switchToDev}
        >
          개발 화면으로 전환
        </button>
      )}
    </section>
  )
}

interface DevMenuProps {
  readonly label: string
  readonly siteIds: readonly string[]
  readonly sites: readonly Site[]
  readonly position: PopupPosition
  onOpen(siteId: string): void
  onClose(): void
}

/** 이름이 같은 상대 환경의 사이트가 없을 때 고르는 목록. */
export function DevMenu({ label, siteIds, sites, position, onOpen, onClose }: DevMenuProps) {
  const items = siteIds.flatMap((id) => {
    const site = sites.find((candidate) => candidate.id === id)
    return site ? [{ key: id, label: siteFullName(site), run: () => onOpen(id) }] : []
  })
  return <PopupMenu label={label} position={position} items={items} onClose={onClose} />
}
