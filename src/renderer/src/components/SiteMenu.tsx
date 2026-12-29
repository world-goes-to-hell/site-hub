import { useState } from 'react'
import type { AccountSummary, Site } from '../../../shared/types'
import { siteFullName } from './labels'
import { PopupMenu, type PopupItem } from './PopupMenu'
import type { MenuRequest } from './SiteEntry'

export interface SiteMenuActions {
  edit(site: Site): void
  toggleFavorite(site: Site): void
  /** 로그인 공간을 따로 쓰는 탭을 연다. accountId가 null이면 새로 로그인이다. */
  openAccount(site: Site, accountId: string | null): void
  /** 옮길 수 없으면 null. */
  mover(request: MenuRequest, step: -1 | 1): (() => void) | null
  remove(site: Site): void
}

interface SiteMenuProps {
  readonly request: MenuRequest
  readonly actions: SiteMenuActions
  onClose(): void
}

function menuItems(
  request: MenuRequest,
  actions: SiteMenuActions,
  pickAccount: () => void
): PopupItem[] {
  const { site } = request
  return [
    { key: 'edit', label: '수정', run: () => actions.edit(site) },
    {
      key: 'favorite',
      label: site.favorite ? '즐겨찾기에서 빼기' : '즐겨찾기에 추가',
      run: () => actions.toggleFavorite(site)
    },
    { key: 'account', label: '다른 계정으로 열기', run: pickAccount },
    { key: 'up', label: '앞으로 이동', run: actions.mover(request, -1) },
    { key: 'down', label: '뒤로 이동', run: actions.mover(request, 1) },
    { key: 'remove', label: '삭제', run: () => actions.remove(site), danger: true }
  ]
}

/** 저장한 계정과 새로 로그인. */
function accountItems(
  accounts: readonly AccountSummary[],
  open: (accountId: string | null) => void
): PopupItem[] {
  const saved = accounts.map(({ id, label }) => ({ key: id, label, run: () => open(id) }))
  return [...saved, { key: 'fresh', label: '새로 로그인', run: () => open(null) }]
}

export function SiteMenu({ request, actions, onClose }: SiteMenuProps) {
  const { site } = request
  const [accounts, setAccounts] = useState<readonly AccountSummary[] | null>(null)
  const pickAccount = (): void => {
    window.hub.listAccounts(site.id).then(
      (result) => setAccounts(result.ok ? result.value : []),
      () => setAccounts([])
    )
  }
  if (accounts) {
    return (
      <PopupMenu
        // 항목이 바뀌면 첫 항목에 초점을 다시 둔다.
        key="accounts"
        label={`${siteFullName(site)} 다른 계정으로 열기`}
        position={request}
        items={accountItems(accounts, (accountId) => actions.openAccount(site, accountId))}
        onClose={onClose}
      />
    )
  }
  return (
    <PopupMenu
      label={`${siteFullName(site)} 관리`}
      position={request}
      items={menuItems(request, actions, pickAccount)}
      onClose={onClose}
    />
  )
}
