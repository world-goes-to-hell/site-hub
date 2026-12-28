import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AppState, TabState } from '../../shared/ipc-shell'
import { resolveAddressInput } from '../../shared/site-rules'
import type { Result, Site } from '../../shared/types'
import { AccountChoiceBar } from './components/AccountChoiceBar'
import { AddressBar } from './components/AddressBar'
import { ErrorBoundary } from './components/ErrorBoundary'
import { FindBar } from './components/FindBar'
import { Home } from './components/Home'
import { LoadError } from './components/LoadError'
import { NoticeBar } from './components/NoticeBar'
import { OverlayLayer, type OpenActions, type Overlay } from './components/OverlayLayer'
import type { PopupPosition } from './components/PopupMenu'
import { ProdBanner } from './components/ProdBanner'
import { SplitView } from './components/SplitView'
import { SavePromptBar } from './components/SavePromptBar'
import { Sidebar } from './components/Sidebar'
import type { SiteActions } from './components/SiteEntry'
import type { SiteMenuActions } from './components/SiteMenu'
import { TabBar } from './components/TabBar'
import { buildHomeModel, moveSite, type HomeModel } from './home-model'
import { SiteIconsContext } from './components/labels'
import { UnreadContext } from './components/unread'
import { useAppState, useContentBounds, useSiteSnapshot } from './hooks'
import { useNewTab, type NewTab } from './new-tab'
import { pairHas, splitTargets, type SplitTarget } from '../../shared/split-view'
import { barTabs, commonTabs } from '../../shared/tab-bar'

type ShowOverlay = (overlay: Overlay | null) => void
type RunCommand = (request: Promise<Result<unknown> | void>) => void

function useOverlay() {
  const [overlay, setOverlay] = useState<Overlay | null>(null)
  // Ctrl+K. 다른 창이나 메뉴가 열려 있으면 그대로 둔다.
  useEffect(
    () =>
      window.hub.onShortcut((name) => {
        if (name === 'search') setOverlay((open) => open ?? { kind: 'search', query: '' })
      }),
    []
  )
  return [overlay, setOverlay] as const
}

/** 새 탭은 탭 줄의 끝에 있다. 보고 있던 새 탭을 닫으면 홈에 남지 않고 왼쪽 탭으로 간다. */
function returningOnClose(newTab: NewTab, { tabs, sites }: AppState, run: RunCommand): NewTab {
  const close = (): void => {
    newTab.close()
    const left = barTabs(tabs, sites).at(-1)
    if (newTab.active && left) run(window.hub.activateTab(left.id))
  }
  return { ...newTab, close }
}

/** 새 탭은 main이 모르므로 Ctrl+W를 받아 여기에서 닫는다. */
function useCloseNewTab({ active, close }: NewTab): void {
  useEffect(
    () => window.hub.onShortcut((name) => name === 'close-tab' && active && close()),
    [active, close]
  )
}

/** 페이지에서 찾기. 다른 탭으로 옮기면 닫는다. */
function useFind(tabId: string | null) {
  const [find, setFind] = useState<{ tabId: string | null; focusKey: number } | null>(null)
  useEffect(
    () =>
      window.hub.onShortcut((name) => {
        if (name === 'find') setFind((open) => ({ tabId, focusKey: (open?.focusKey ?? 0) + 1 }))
      }),
    [tabId]
  )
  useEffect(() => () => setFind(null), [tabId])
  const shown = tabId !== null && find?.tabId === tabId ? find : null
  return shown && { focusKey: shown.focusKey, close: () => setFind(null) }
}

/** 창이 열리면 사이트 화면이 물러나므로, 먼저 찍은 뒤에 표시하는 창을 연다. */
function useCapture(show: ShowOverlay, run: RunCommand): () => void {
  const take = (): void => {
    const taken = window.hub.takeCapture()
    run(taken)
    taken.then(
      (result) => result.ok && show({ kind: 'capture', source: result.value }),
      () => undefined
    )
  }
  const latest = useRef(take)
  useEffect(() => {
    latest.current = take
  })
  useEffect(() => window.hub.onShortcut((name) => name === 'capture' && latest.current()), [])
  return take
}

/** 요청을 보내고, 실패하면 이유를 알림으로 보여 준다. */
function useCommands() {
  const [failure, setFailure] = useState<string | null>(null)
  const run: RunCommand = (request) => {
    setFailure(null)
    request.then(
      (result) => result && !result.ok && setFailure(result.reason),
      () => setFailure('요청을 처리하지 못했습니다. 다시 시도하세요.')
    )
  }
  return { failure, run }
}

function setFavorite({ id, order, ...input }: Site, favorite: boolean): Promise<Result<Site>> {
  return window.hub.updateSite(id, { ...input, favorite })
}

/**
 * 개발 탭이 운영 주소에 가 있으면 다시 보여 주는 것만으로는 돌아가지 않으므로 개발 시작 주소를 연다.
 * 그 밖의 열어 둔 개발 탭은 보던 화면을 그대로 둔다.
 */
function openDev(siteId: string, { sites, tabs }: AppState): Promise<void> {
  const strayed = tabs.some((tab) => tab.siteId === siteId && tab.screenEnv === 'prod')
  const start = strayed ? sites.find((site) => site.id === siteId)?.url : undefined
  return window.hub.openSite(siteId, start)
}

/** 사이트를 열고 고치는 동작. 사이드바, 홈, 관리 메뉴, 검색 창이 함께 쓴다. */
function siteCommands(state: AppState, show: ShowOverlay, run: RunCommand) {
  const { sites } = state
  const closeAndRun: RunCommand = (request) => {
    show(null)
    run(request)
  }
  const siteActions: SiteActions = {
    open: (site) => run(window.hub.openSite(site.id)),
    openMenu: (request) => show({ kind: 'menu', request })
  }
  const menuActions: SiteMenuActions = {
    edit: (site) => show({ kind: 'form', site }),
    remove: (site) => show({ kind: 'delete', site }),
    toggleFavorite: (site) => closeAndRun(setFavorite(site, !site.favorite)),
    mover({ site, peers }, step) {
      const ids = moveSite(sites, peers, site.id, step)
      return ids && (() => closeAndRun(window.hub.reorderSites(ids)))
    }
  }
  const openActions: OpenActions = {
    site: (siteId) => closeAndRun(window.hub.openSite(siteId)),
    dev: (siteId) => closeAndRun(openDev(siteId, state)),
    address: (text) => closeAndRun(window.hub.submitAddress(text)),
    split: (target) => closeAndRun(window.hub.openSplit(target))
  }
  // 검색어는 주소로 열 수 없으므로 검색 창으로 보낸다.
  const enterAddress = (text: string): void => {
    if (resolveAddressInput(text, sites).kind !== 'search') run(window.hub.submitAddress(text))
    else show({ kind: 'search', query: text.trim() })
  }
  return { siteActions, menuActions, openActions, enterAddress }
}

interface AccountBarsProps {
  readonly state: AppState
  readonly run: RunCommand
}

/** 보고 있는 탭의 계정 띠. 내용은 main이 정한다. */
function AccountBars({ state, run }: AccountBarsProps) {
  const { sites, savePrompt, accountChoice } = state
  return (
    <>
      {savePrompt && (
        <SavePromptBar
          prompt={savePrompt}
          sites={sites}
          onAnswer={(save) => run(window.hub.answerSavePrompt(savePrompt.id, save))}
        />
      )}
      {accountChoice && (
        <AccountChoiceBar
          choice={accountChoice}
          onChoose={(accountId) => run(window.hub.fillAccount(accountId))}
          onClose={() => run(window.hub.dismissAccountChoice())}
        />
      )}
    </>
  )
}

interface WorkspaceProps {
  readonly tab: TabState | null
  readonly sites: readonly Site[]
  readonly notice: ReactNode
  readonly accountBars: ReactNode
  readonly findBar: ReactNode
  readonly home: ReactNode
  /** 창이나 메뉴가 열려 있는 동안 깔아 두는 사이트 화면(탭 id마다). */
  readonly snapshots: Readonly<Record<string, string>>
  /** 나란히 보이는 두 탭. */
  readonly pair: { readonly left: TabState; readonly right: TabState } | null
  onOpen(siteId: string): void
  onSplit(target: SplitTarget): void
  run: RunCommand
  show: ShowOverlay
}

type TabBodyProps = Pick<WorkspaceProps, 'sites' | 'snapshots' | 'run'> & { readonly tab: TabState }

/** 사이트 화면이 놓일 자리. 화면이 물러난 동안에는 마지막 모습이나 오류를 보여 준다. */
function TabBody({ tab, sites, snapshots, run }: TabBodyProps) {
  const retry = async (): Promise<void> => {
    await window.hub.activateTab(tab.id)
    await window.hub.navigate('reload')
  }
  if (tab.loadError) {
    return <LoadError tab={tab} sites={sites} message={tab.loadError} onRetry={() => run(retry())} />
  }
  const snapshot = snapshots[tab.id]
  return snapshot ? <img className="site-snapshot" src={snapshot} alt="" /> : null
}

/** 띠와 알림이 생기면 아래의 main이 줄고, 사이트 화면도 그 자리에 맞춰진다. */
function Workspace(props: WorkspaceProps) {
  const { tab, sites, notice, accountBars, findBar, home, snapshots, pair, run } = props
  const { onOpen, onSplit, show } = props
  const contentRef = useContentBounds()
  return (
    <div className="workspace">
      {tab?.screenEnv === 'prod' && !pair && (
        <ProdBanner
          tab={tab}
          sites={sites}
          onOpen={onOpen}
          onChoose={(siteIds, position) => show({ kind: 'dev-menu', siteIds, position })}
          onSplit={(id) => onSplit({ kind: 'site', id })}
        />
      )}
      {notice}
      {accountBars}
      {findBar}
      <main ref={contentRef}>
        {tab === null && home}
        {tab && !pair && <TabBody tab={tab} sites={sites} snapshots={snapshots} run={run} />}
        {tab && pair && (
          <SplitView
            key={`${pair.left.id} ${pair.right.id}`}
            {...pair}
            activeTabId={tab.id}
            sites={sites}
            onActivate={(id) => run(window.hub.activateTab(id))}
            onKeep={(id) => run(window.hub.endSplit(id))}
            renderBody={(each) => <TabBody tab={each} sites={sites} snapshots={snapshots} run={run} />}
          />
        )}
      </main>
    </div>
  )
}

interface NavigationProps {
  readonly state: AppState
  readonly model: HomeModel
  readonly commands: ReturnType<typeof siteCommands>
  readonly run: RunCommand
  readonly overlay: Overlay | null
  readonly newTab: NewTab
  onCapture(): void
  show: ShowOverlay
}

/** 탭, 주소 줄, 왼쪽 목록. */
function Navigation(props: NavigationProps) {
  const { state, model, commands, run, overlay, newTab, onCapture, show } = props
  const { sites, tabs, activeTabId } = state
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null
  const activate = (tabId: string | null): void => {
    newTab.leave()
    run(window.hub.activateTab(tabId))
  }
  const openNewTab = (): void => {
    newTab.select()
    run(window.hub.activateTab(null))
  }
  const close = (tabId: string): void => run(window.hub.closeTab(tabId))
  const activeSite = sites.find((site) => site.id === activeTab?.siteId)
  const siteId = activeSite?.id
  // 세션이 끝나 소개 화면으로 밀려난 사이트를 등록한 주소로 되돌린다. 임시 탭은 앱 홈으로 간다.
  const goHome = (): void => {
    if (activeSite) run(window.hub.openSite(activeSite.id, activeSite.url))
    else activate(null)
  }
  const accounts = siteId
    ? { open: overlay?.kind === 'accounts', show: () => show({ kind: 'accounts', siteId }) }
    : null
  const isSplit = pairHas(state.split, activeTabId)
  const canSplit = activeTab !== null && splitTargets(activeTab, tabs, sites).length > 0
  const split = activeTab &&
    (isSplit || canSplit) && {
      active: isSplit,
      toggle: (position: PopupPosition) =>
        isSplit
          ? run(window.hub.endSplit(activeTab.id))
          : show({ kind: 'split-menu', tabId: activeTab.id, position })
    }
  return (
    <>
      <TabBar
        tabs={tabs}
        sites={sites}
        activeTabId={activeTabId}
        newTab={newTab}
        onActivate={activate}
        onClose={close}
        onNewTab={openNewTab}
      />
      <AddressBar
        tab={activeTab}
        focusKey={newTab.active ? newTab.focusKey : null}
        onNavigate={(action) => run(window.hub.navigate(action))}
        onHome={goHome}
        onSubmit={commands.enterAddress}
        accounts={accounts}
        split={split || null}
        onCapture={onCapture}
      />
      <Sidebar
        model={model}
        activeSiteId={activeTab?.siteId ?? null}
        atHome={activeTab === null && !newTab.active}
        openSites={commonTabs(tabs, sites)}
        sites={sites}
        onReorder={(ids) => run(window.hub.reorderSites(ids))}
        actions={commands.siteActions}
        onClose={close}
        onHome={() => activate(null)}
        onAdd={() => show({ kind: 'form', site: null })}
        onSettings={() => show({ kind: 'settings' })}
        onDownloads={() => show({ kind: 'downloads' })}
        onNotifications={() => show({ kind: 'notifications' })}
      />
    </>
  )
}

/**
 * 계정 창은 연 사이트의 탭을 보는 동안에만 둔다. 탭이 바뀌거나 사이트가 지워지면 닫아,
 * 다른 화면 위에 남의 계정이 남지 않게 한다.
 */
function useValidOverlay(activeSiteId: string | null) {
  const [overlay, setOverlay] = useOverlay()
  const stale = overlay?.kind === 'accounts' && overlay.siteId !== activeSiteId
  useEffect(() => {
    if (stale) setOverlay(null)
  }, [stale, setOverlay])
  return [stale ? null : overlay, setOverlay] as const
}

function shownPair({ split, tabs, activeTabId }: AppState): WorkspaceProps['pair'] {
  if (!pairHas(split, activeTabId)) return null
  const left = tabs.find(({ id }) => id === split.left)
  const right = tabs.find(({ id }) => id === split.right)
  return left && right ? { left, right } : null
}

function Shell({ state }: { readonly state: AppState }) {
  const { sites, tabs, activeTabId } = state
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null
  const [overlay, setOverlay] = useValidOverlay(activeTab?.siteId ?? null)
  const { snapshots, covered } = useSiteSnapshot(overlay !== null)
  const { failure, run } = useCommands()
  const find = useFind(activeTabId)
  const capture = useCapture(setOverlay, run)
  const newTab = returningOnClose(useNewTab(activeTabId), state, run)
  useCloseNewTab(newTab)
  const model = buildHomeModel(sites)
  const notice = [state.notice, failure].filter((text) => text !== null).join('\n')

  const closeBroken = (): void => {
    setOverlay(null)
    run(Promise.resolve({ ok: false, reason: '창을 여는 중에 문제가 생겼습니다. 앱을 다시 켜 보세요.' }))
  }
  const commands = siteCommands(state, setOverlay, run)
  const add = (): void => setOverlay({ kind: 'form', site: null })
  return (
    <SiteIconsContext.Provider value={state.icons}>
      <UnreadContext.Provider value={state.unread}>
        <div className="shell" data-covered={covered}>
          <Navigation
            state={state}
            model={model}
            commands={commands}
            run={run}
            overlay={overlay}
            newTab={newTab}
            onCapture={capture}
            show={setOverlay}
          />
          <Workspace
            tab={activeTab}
            sites={sites}
            notice={
              notice && <NoticeBar notice={notice} onDismiss={() => run(window.hub.dismissNotice())} />
            }
            accountBars={<AccountBars state={state} run={run} />}
            findBar={find && <FindBar key={activeTabId} focusKey={find.focusKey} onClose={find.close} />}
            home={<Home model={model} actions={commands.siteActions} onAdd={add} />}
            onOpen={commands.openActions.dev}
            onSplit={commands.openActions.split}
            run={run}
            pair={shownPair(state)}
            show={setOverlay}
            snapshots={snapshots}
          />
          {overlay && (
            <ErrorBoundary key={overlay.kind} fallback={null} onError={closeBroken}>
              <OverlayLayer
                overlay={overlay}
                sites={sites}
                tabs={tabs}
                chatSiteId={state.chatSiteId}
                menuActions={commands.menuActions}
                openActions={commands.openActions}
                onImport={() => setOverlay({ kind: 'import' })}
                onClose={() => setOverlay(null)}
              />
            </ErrorBoundary>
          )}
        </div>
      </UnreadContext.Provider>
    </SiteIconsContext.Provider>
  )
}

export function App() {
  const state = useAppState()
  return state && <Shell state={state} />
}
