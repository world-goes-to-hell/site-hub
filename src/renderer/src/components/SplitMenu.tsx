import type { TabState } from '../../../shared/ipc-shell'
import { splitTargets, type SplitTarget } from '../../../shared/split-view'
import type { Site } from '../../../shared/types'
import { siteFullName, withAccount } from './labels'
import { PopupMenu, type PopupPosition } from './PopupMenu'

interface SplitMenuProps {
  readonly tab: TabState
  readonly tabs: readonly TabState[]
  readonly sites: readonly Site[]
  readonly position: PopupPosition
  onChoose(target: SplitTarget): void
  onClose(): void
}

function labelOf({ kind, id }: SplitTarget, tabs: readonly TabState[], sites: readonly Site[]): string {
  const tab = kind === 'tab' ? tabs.find((open) => open.id === id) : undefined
  const siteId = kind === 'site' ? id : tab?.siteId
  const site = sites.find((candidate) => candidate.id === siteId)
  const name = site ? siteFullName(site) : tab?.title || tab?.url || ''
  return withAccount(name, tab?.account)
}

/** 보고 있는 탭 옆에 무엇을 놓을지 고른다. */
export function SplitMenu({ tab, tabs, sites, position, onChoose, onClose }: SplitMenuProps) {
  const items = splitTargets(tab, tabs, sites).map((target) => ({
    key: `${target.kind}-${target.id}`,
    label: labelOf(target, tabs, sites),
    run: () => onChoose(target)
  }))
  return <PopupMenu label="나란히 볼 화면 선택" position={position} items={items} onClose={onClose} />
}
