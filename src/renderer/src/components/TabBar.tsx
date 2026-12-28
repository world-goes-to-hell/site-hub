import { useEffect, useRef, type ReactNode } from 'react'
import type { TabState } from '../../../shared/ipc-shell'
import { barTabs } from '../../../shared/tab-bar'
import type { Site } from '../../../shared/types'
import { siteLabel } from '../home-model'
import type { NewTab } from '../new-tab'
import { Icon } from './icons'
import { ENV_NAME, SiteIcon } from './labels'
import { UnreadBadge } from './unread'

interface TabBarProps {
  readonly tabs: readonly TabState[]
  readonly sites: readonly Site[]
  readonly activeTabId: string | null
  readonly newTab: NewTab
  onActivate(tabId: string | null): void
  onClose(tabId: string): void
  onNewTab(): void
}

interface TabFrameProps {
  readonly active: boolean
  readonly title: string
  /** 개발과 운영 탭의 색. */
  readonly tone?: string
  readonly closeLabel: string
  readonly children: ReactNode
  onActivate(): void
  onClose(): void
}

function TabFrame(props: TabFrameProps) {
  const { active, title, tone, closeLabel, children, onActivate, onClose } = props
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [active])
  return (
    <div
      ref={ref}
      className={tone ? `tab ${tone}` : 'tab'}
      data-active={active}
      onAuxClick={(event) => event.button === 1 && onClose()}
    >
      <button
        type="button"
        className="tab-open"
        title={title}
        aria-current={active ? 'page' : undefined}
        onClick={onActivate}
      >
        {children}
      </button>
      <button type="button" className="tab-close" aria-label={closeLabel} onClick={onClose}>
        <Icon name="close" />
      </button>
    </div>
  )
}

interface TabProps {
  readonly tab: TabState
  readonly site: Site | undefined
  readonly active: boolean
  onActivate(): void
  onClose(): void
}

function Tab({ tab, site, active, onActivate, onClose }: TabProps) {
  const label = site ? siteLabel(site) : tab.title || tab.url
  // 환경은 탭의 색으로 보이고, 글자는 올려놓았을 때의 설명과 화면 낭독기에 남긴다.
  const env = tab.screenEnv === 'common' ? null : tab.screenEnv
  return (
    <TabFrame
      active={active}
      tone={env ? `env-${env}` : undefined}
      title={`${env ? `${label} (${ENV_NAME[env]})` : label}\n${tab.url}`}
      closeLabel={`${label} 탭 닫기`}
      onActivate={onActivate}
      onClose={onClose}
    >
      {site && <SiteIcon site={site} />}
      {!site && tab.icon && <img className="site-icon favicon" src={tab.icon} alt="" />}
      {env && <span className="visually-hidden">{ENV_NAME[env]}</span>}
      {site?.project && <span className="tab-group ellipsis">{site.project}</span>}
      <span className="ellipsis">{site ? site.name : label}</span>
      <UnreadBadge siteId={tab.siteId} />
    </TabFrame>
  )
}

/** 홈, 프로젝트 사이트와 임시 탭, 새 탭, + 버튼. 공통 업무 사이트는 왼쪽 목록에 있다. */
export function TabBar(props: TabBarProps) {
  const { tabs, sites, activeTabId, newTab, onActivate, onClose, onNewTab } = props
  const atHome = activeTabId === null && !newTab.active
  return (
    <div className="tab-bar">
      <nav className="tabs" aria-label="열린 탭">
        <div className="tab tab-home" data-active={atHome}>
          <button
            type="button"
            className="tab-open"
            aria-current={atHome ? 'page' : undefined}
            onClick={() => onActivate(null)}
          >
            <Icon name="home" />홈
          </button>
        </div>
        {barTabs(tabs, sites).map((tab) => (
          <Tab
            key={tab.id}
            tab={tab}
            site={sites.find((site) => site.id === tab.siteId)}
            active={tab.id === activeTabId}
            onActivate={() => onActivate(tab.id)}
            onClose={() => onClose(tab.id)}
          />
        ))}
        {newTab.open && (
          <TabFrame
            active={newTab.active}
            title="새 탭"
            closeLabel="새 탭 닫기"
            onActivate={onNewTab}
            onClose={newTab.close}
          >
            <Icon name="search" />
            <span className="ellipsis">새 탭</span>
          </TabFrame>
        )}
        <button
          type="button"
          className="tab-add"
          aria-label="새 탭 추가"
          title="새 탭"
          onClick={onNewTab}
        >
          <Icon name="plus" />
        </button>
      </nav>
    </div>
  )
}
