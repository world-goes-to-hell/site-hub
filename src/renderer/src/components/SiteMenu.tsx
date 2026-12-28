import type { Site } from '../../../shared/types'
import { siteFullName } from './labels'
import { PopupMenu, type PopupItem } from './PopupMenu'
import type { MenuRequest } from './SiteEntry'

export interface SiteMenuActions {
  edit(site: Site): void
  toggleFavorite(site: Site): void
  /** 옮길 수 없으면 null. */
  mover(request: MenuRequest, step: -1 | 1): (() => void) | null
  remove(site: Site): void
}

interface SiteMenuProps {
  readonly request: MenuRequest
  readonly actions: SiteMenuActions
  onClose(): void
}

function menuItems(request: MenuRequest, actions: SiteMenuActions): PopupItem[] {
  const { site } = request
  return [
    { key: 'edit', label: '수정', run: () => actions.edit(site) },
    {
      key: 'favorite',
      label: site.favorite ? '즐겨찾기에서 빼기' : '즐겨찾기에 추가',
      run: () => actions.toggleFavorite(site)
    },
    { key: 'up', label: '앞으로 이동', run: actions.mover(request, -1) },
    { key: 'down', label: '뒤로 이동', run: actions.mover(request, 1) },
    { key: 'remove', label: '삭제', run: () => actions.remove(site), danger: true }
  ]
}

export function SiteMenu({ request, actions, onClose }: SiteMenuProps) {
  return (
    <PopupMenu
      label={`${siteFullName(request.site)} 관리`}
      position={request}
      items={menuItems(request, actions)}
      onClose={onClose}
    />
  )
}
