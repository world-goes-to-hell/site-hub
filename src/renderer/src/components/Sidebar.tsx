import type { Site } from '../../../shared/types'
import { useDownloads } from '../downloads-hook'
import { useDragOrder } from '../drag-order'
import { dropProject, dropSite, siteLabel, swapSite, type HomeModel, type ProjectGroup } from '../home-model'
import { useShortcut, useStored } from '../hooks'
import { BrandMark, Icon, type IconName } from './icons'
import { ENV_NAME, EnvBadge, siteFullName, SiteIcon } from './labels'
import { SiteEntry, type SiteActions } from './SiteEntry'
import { UnreadBadge } from './unread'

interface ListProps {
  readonly model: HomeModel
  readonly activeSiteId: string | null
  readonly actions: SiteActions
  /** 열려 있는 공통 업무 사이트의 id와 탭 id. */
  readonly openSites: ReadonlyMap<string, string>
  onClose(tabId: string): void
  /** 끌어서 순서를 바꿀 때 계산에 쓰는 모든 사이트. */
  readonly sites: readonly Site[]
  onReorder(ids: readonly string[]): void
}

interface SidebarProps extends ListProps {
  readonly atHome: boolean
  onHome(): void
  onAdd(): void
  onSettings(): void
  onDownloads(): void
  onNotifications(): void
}

function RailButton(props: { icon: IconName; label: string; active?: boolean; onClick(): void }) {
  const { icon, label, active, onClick } = props
  return (
    <button
      type="button"
      className="rail-button"
      aria-label={label}
      title={label}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  )
}

function SectionTitle({ children }: { readonly children: string }) {
  return <h2 className="list-title">{children}</h2>
}

interface SiteListProps {
  readonly list: readonly Site[]
  readonly activeSiteId: string | null
  readonly actions: SiteActions
}

type OrderProps = Pick<ListProps, 'sites' | 'onReorder'>

type TileListProps = Pick<SiteListProps, 'activeSiteId' | 'actions'> &
  Pick<ListProps, 'openSites' | 'onClose'> &
  OrderProps & { readonly list: readonly Site[] }

/** 한 묶음(peers) 안에서 끌어 놓은 결과를 저장한다. */
function useSiteOrder(
  peers: readonly Site[],
  { sites, onReorder }: OrderProps,
  arrange: typeof dropSite
) {
  return useDragOrder((from, to) => {
    const ids = arrange(sites, peers, from, to)
    if (ids) onReorder(ids)
  })
}

/** 열려 있으면 그 탭을 닫는 동작. */
function closer({ openSites, onClose }: Pick<ListProps, 'openSites' | 'onClose'>, siteId: string) {
  const tabId = openSites.get(siteId)
  return tabId === undefined ? undefined : () => onClose(tabId)
}

/** 즐겨찾기와 공통 업무. 프로젝트 목록과 모양이 달라야 위치와 아이콘으로 바로 찾는다. */
function SiteTiles(props: TileListProps) {
  const { list, activeSiteId, actions } = props
  const order = useSiteOrder(list, props, swapSite)
  return (
    <div className="tiles">
      {list.map((site) => (
        <SiteEntry
          key={site.id}
          className="tile"
          menuButton={false}
          site={site}
          peers={list}
          drag={{ ...order.source(site.id), ...order.target(site.id) }}
          actions={actions}
          active={site.id === activeSiteId}
          onClose={closer(props, site.id)}
        >
          <SiteIcon site={site} />
          <span className="tile-name">{siteLabel(site)}</span>
          {site.project !== null && <EnvBadge env={site.env} />}
          <UnreadBadge siteId={site.id} />
        </SiteEntry>
      ))}
    </div>
  )
}

/** 프로젝트 안의 사이트. 환경은 묶음의 이름과 색으로 보여 준다. */
function SiteRows(props: SiteListProps & OrderProps) {
  const { list, activeSiteId, actions } = props
  const order = useSiteOrder(list, props, dropSite)
  return list.map((site) => (
    <SiteEntry
      key={site.id}
      className="list-item"
      site={site}
      peers={list}
      drag={{ ...order.source(site.id), ...order.target(site.id) }}
      actions={actions}
      active={site.id === activeSiteId}
    >
      <SiteIcon site={site} />
      <span className="ellipsis">{site.name}</span>
      <UnreadBadge siteId={site.id} />
    </SiteEntry>
  ))
}

interface ProjectItemProps extends Pick<ListProps, 'activeSiteId' | 'actions'>, OrderProps {
  readonly project: ProjectGroup
  readonly folders: ReturnType<typeof useDragOrder>
  readonly open: boolean
  onToggle(): void
}

function ProjectItem(props: ProjectItemProps) {
  const { project, folders, open, onToggle, activeSiteId, actions, sites, onReorder } = props
  return (
    <div className="project-item" {...folders.target(project.name)}>
      <button
        {...folders.source(project.name)}
        type="button"
        className="project-toggle"
        title={project.name}
        aria-expanded={open}
        onClick={onToggle}
      >
        <Icon name="chevron" />
        <span className="ellipsis">{project.name}</span>
      </button>
      {/* 접은 뒤에도 두어 높이가 이어서 바뀐다. 접힌 동안에는 보이지 않아 초점도 가지 않는다. */}
      <div className="project-body" data-open={open}>
        <div>
          {project.rows.map(({ env, sites: rows }) => (
            <div
              key={env}
              className={`project-env env-${env}`}
              role="group"
              aria-label={ENV_NAME[env]}
            >
              <span className="env-title" aria-hidden="true">
                {ENV_NAME[env]}
              </span>
              <SiteRows
                list={rows}
                {...{ activeSiteId, actions, sites, onReorder }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

const parseNames = (raw: unknown): readonly string[] =>
  Array.isArray(raw) ? raw.filter((name) => typeof name === 'string') : []

function FullList(props: ListProps) {
  const { model, activeSiteId, actions, openSites, onClose, sites, onReorder } = props
  const { favorites, common, projects } = model
  const tiles = { activeSiteId, actions, openSites, onClose, sites, onReorder }
  const folders = useDragOrder((from, to) => {
    const ids = dropProject(sites, from, to)
    if (ids) onReorder(ids)
  })
  const [closed, setClosed] = useStored('sidebar.closedProjects', parseNames)
  const toggle = (name: string): void =>
    setClosed(closed.includes(name) ? closed.filter((other) => other !== name) : [...closed, name])
  return (
    <nav className="list" aria-label="사이트 목록">
      {favorites.length > 0 && (
        <>
          <SectionTitle>즐겨찾기</SectionTitle>
          <SiteTiles list={favorites} {...tiles} />
        </>
      )}
      {common.length > 0 && (
        <>
          <SectionTitle>공통 업무</SectionTitle>
          <SiteTiles list={common} {...tiles} />
        </>
      )}
      {projects.length > 0 && <SectionTitle>프로젝트</SectionTitle>}
      {projects.map((project) => (
        <ProjectItem
          key={project.name}
          project={project}
          folders={folders}
          sites={sites}
          onReorder={onReorder}
          open={!closed.includes(project.name)}
          onToggle={() => toggle(project.name)}
          activeSiteId={activeSiteId}
          actions={actions}
        />
      ))}
    </nav>
  )
}

function Rail(props: SidebarProps & { onExpand(): void }) {
  const { model, activeSiteId, actions, atHome, openSites, onHome, onExpand } = props
  // 탭 줄에 없는 공통 업무 사이트는 접은 목록에서도 오갈 수 있어야 한다.
  const shown = [
    ...model.favorites,
    ...model.common.filter((site) => !site.favorite && openSites.has(site.id))
  ]
  return (
    <nav className="list" aria-label="사이트 목록">
      <RailButton icon="home" label="홈" active={atHome} onClick={onHome} />
      {shown.map((site) => (
        <button
          key={site.id}
          type="button"
          className="rail-button"
          aria-label={siteFullName(site)}
          title={siteFullName(site)}
          aria-current={site.id === activeSiteId ? 'page' : undefined}
          aria-description={openSites.has(site.id) ? '열려 있음' : undefined}
          onClick={() => actions.open(site)}
          onAuxClick={(event) => event.button === 1 && closer(props, site.id)?.()}
        >
          <SiteIcon site={site} />
          <UnreadBadge siteId={site.id} />
          {openSites.has(site.id) && <span className="open-dot" aria-hidden="true" />}
        </button>
      ))}
      {model.projects.length > 0 && (
        <>
          <hr />
          <RailButton icon="folder" label="프로젝트 보기" onClick={onExpand} />
        </>
      )}
    </nav>
  )
}

interface FooterButtonProps {
  readonly icon: IconName
  readonly className: string
  readonly label: string
  readonly iconOnly: boolean
  onClick(): void
}

function FooterButton({ icon, className, label, iconOnly, onClick }: FooterButtonProps) {
  return (
    <button type="button" className={className} title={label} onClick={onClick}>
      <Icon name={icon} />
      <span className={iconOnly ? 'visually-hidden' : undefined}>{label}</span>
    </button>
  )
}

/** 받는 중인 파일이 있으면 수를 얹는다. */
function DownloadsButton({ onClick }: { onClick(): void }) {
  const running = useDownloads().filter((entry) => entry.status === 'progressing').length
  const label = running > 0 ? `내려받기 (${running}개 받는 중)` : '내려받기'
  return (
    <button type="button" className="settings-button" title={label} onClick={onClick}>
      <Icon name="download" />
      <span className="visually-hidden">{label}</span>
      {running > 0 && (
        <span className="footer-count" aria-hidden="true">
          {running}
        </span>
      )}
    </button>
  )
}

export function Sidebar(props: SidebarProps) {
  const [collapsed, setCollapsed] = useStored('sidebar.collapsed', (raw) => raw === true)
  const toggleLabel = collapsed ? '목록 펼치기' : '목록 접기'
  useShortcut((name) => {
    if (name === 'toggle-sidebar') setCollapsed(!collapsed)
  })
  return (
    <aside className="sidebar" data-collapsed={collapsed}>
      <header>
        <BrandMark />
        {!collapsed && <span className="brand-name">Site.Hub</span>}
        <button
          type="button"
          className="icon-button"
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={() => setCollapsed(!collapsed)}
        >
          <Icon name="panel" />
        </button>
      </header>
      {collapsed ? <Rail {...props} onExpand={() => setCollapsed(false)} /> : <FullList {...props} />}
      <footer>
        <FooterButton
          icon="plus"
          className="add-site"
          label="사이트 추가"
          iconOnly={collapsed}
          onClick={props.onAdd}
        />
        <FooterButton
          icon="bell"
          className="settings-button"
          label="알림"
          iconOnly
          onClick={props.onNotifications}
        />
        <DownloadsButton onClick={props.onDownloads} />
        <FooterButton
          icon="gear"
          className="settings-button"
          label="설정"
          iconOnly
          onClick={props.onSettings}
        />
      </footer>
    </aside>
  )
}
