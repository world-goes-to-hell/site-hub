import { useId } from 'react'
import { type HomeModel, type ProjectGroup } from '../home-model'
import type { SavedScreen } from '../screen-actions'
import type { PopupPosition } from './PopupMenu'
import { EnvBadge, siteFullName, SiteIcon } from './labels'
import { SiteEntry, type SiteActions } from './SiteEntry'

interface HomeProps {
  readonly model: HomeModel
  readonly actions: SiteActions
  readonly screens: readonly SavedScreen[]
  onOpenScreen(screenId: string): void
  onScreenMenu(screenId: string, position: PopupPosition): void
  onAdd(): void
}

type ScreenListProps = Pick<HomeProps, 'screens' | 'onOpenScreen' | 'onScreenMenu'>

function ScreenList({ screens, onOpenScreen, onScreenMenu }: ScreenListProps) {
  return (
    <section aria-labelledby="home-screens">
      <h2 id="home-screens">화면 바로 가기</h2>
      <div className="common-grid">
        {screens.map(({ screen, site }) => (
          <div
            key={screen.id}
            className="site-entry card"
            onContextMenu={(event) => {
              event.preventDefault()
              onScreenMenu(screen.id, { x: event.clientX, y: event.clientY })
            }}
          >
            <button
              type="button"
              className="site-open"
              title={`${screen.name}\n${siteFullName(site)} ${screen.path}`}
              onClick={() => onOpenScreen(screen.id)}
            >
              <SiteIcon site={site} />
              <span className="ellipsis">{screen.name}</span>
              <span className="ellipsis screen-site">{siteFullName(site)}</span>
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

function ProjectCard({ project, actions }: { project: ProjectGroup; actions: SiteActions }) {
  const id = useId()
  return (
    <section className="project-card" aria-labelledby={id}>
      <h3 id={id}>{project.name}</h3>
      <div className="env-columns">
        {project.rows.map(({ env, sites }) => (
          <div key={env} className={`env-column env-${env}`}>
            <EnvBadge env={env} />
            <div className="env-sites">
              {sites.map((site) => (
                <SiteEntry key={site.id} className="home-row" site={site} peers={sites} actions={actions}>
                  <SiteIcon site={site} />
                  <span className="ellipsis">{site.name}</span>
                </SiteEntry>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function EmptyHome({ onAdd }: { onAdd(): void }) {
  return (
    <div className="home-empty">
      <h2>아직 등록한 사이트가 없습니다</h2>
      <p>자주 쓰는 사이트를 추가하면 여기에서 바로 열 수 있습니다. 로그인은 사이트마다 따로 유지됩니다.</p>
      <button type="button" className="primary" onClick={onAdd}>
        첫 사이트 추가
      </button>
    </div>
  )
}

export function Home(props: HomeProps) {
  const { model, actions, screens, onAdd } = props
  const { common, projects } = model
  return (
    <div className="home">
      {/* 화면 이름은 탭에 보이므로 화면 낭독기에만 알린다. */}
      <h1 className="visually-hidden">홈</h1>
      <div className="home-body">
        {common.length === 0 && projects.length === 0 && <EmptyHome onAdd={onAdd} />}
        {common.length > 0 && (
          <section>
            <h2>공통 업무</h2>
            <div className="common-grid">
              {common.map((site) => (
                <SiteEntry key={site.id} className="card" site={site} peers={common} actions={actions}>
                  <SiteIcon site={site} />
                  <span className="ellipsis">{site.name}</span>
                </SiteEntry>
              ))}
            </div>
          </section>
        )}
        {screens.length > 0 && <ScreenList {...props} />}
        {projects.length > 0 && (
          <section>
            <h2>프로젝트</h2>
            <div className="project-grid">
              {projects.map((project) => (
                <ProjectCard key={project.name} project={project} actions={actions} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
