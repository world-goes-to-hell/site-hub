import type { HTMLAttributes, MouseEvent, ReactNode } from 'react'
import type { Site } from '../../../shared/types'
import { Icon } from './icons'
import { siteFullName } from './labels'

export interface MenuRequest {
  readonly site: Site
  /** 같은 묶음에 보이는 사이트. 순서는 이 안에서 바꾼다. */
  readonly peers: readonly Site[]
  readonly x: number
  readonly y: number
}

export interface SiteActions {
  open(site: Site): void
  openMenu(request: MenuRequest): void
}

export interface SiteEntryProps {
  readonly site: Site
  readonly peers: readonly Site[]
  readonly actions: SiteActions
  readonly className: string
  readonly active?: boolean
  readonly children: ReactNode
  /** 열려 있어 여기에서 닫는 사이트만 준다. */
  onClose?(): void
  /** 카드에는 두지 않는다. 메뉴는 오른쪽 클릭으로 연다. */
  readonly menuButton?: boolean
  /** 끌어서 순서를 바꾸는 목록에서만 준다. */
  readonly drag?: HTMLAttributes<HTMLElement>
}

/** 사이트를 여는 버튼. 관리 메뉴는 오른쪽 클릭이나 메뉴 버튼으로 연다. */
export function SiteEntry(props: SiteEntryProps) {
  const { site, peers, actions, className, active, children, onClose, drag } = props
  const { menuButton = true } = props
  const openAtPointer = (event: MouseEvent): void => {
    event.preventDefault()
    actions.openMenu({ site, peers, x: event.clientX, y: event.clientY })
  }
  const openBelow = (event: MouseEvent<HTMLElement>): void => {
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    actions.openMenu({ site, peers, x: left, y: bottom + 4 })
  }
  return (
    <div
      {...drag}
      className={`site-entry ${className}`}
      data-open={onClose !== undefined}
      onContextMenu={openAtPointer}
      onAuxClick={(event) => event.button === 1 && onClose?.()}
    >
      <button
        type="button"
        className="site-open"
        title={`${site.name}\n${site.url}`}
        aria-current={active ? 'page' : undefined}
        aria-description={onClose && '열려 있음'}
        onClick={() => actions.open(site)}
      >
        {children}
      </button>
      {menuButton && (
        <button
          type="button"
          className="site-more"
          aria-label={`${siteFullName(site)} 관리`}
          aria-haspopup="menu"
          onClick={openBelow}
        >
          <Icon name="more" />
        </button>
      )}
      {onClose && <span className="open-dot" aria-hidden="true" />}
    </div>
  )
}
