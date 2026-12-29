import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AppState, TabState } from '../../shared/ipc-shell'
import { screenTarget } from '../../shared/screens'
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
import { prodCounterpart, ProdBanner } from './components/ProdBanner'
import { SplitView } from './components/SplitView'
import { SavePromptBar } from './components/SavePromptBar'
import { Sidebar } from './components/Sidebar'
import type { SiteActions } from './components/SiteEntry'
import type { SiteMenuActions } from './components/SiteMenu'
import { TabBar } from './components/TabBar'
import { counterpartActions } from './counterpart-actions'
import { buildHomeModel, moveSite, type HomeModel } from './home-model'
import { SiteIconsContext } from './components/labels'
import { UnreadContext } from './components/unread'
import { useAppState, useContentBounds, useShortcut, useSiteSnapshot } from './hooks'
import { useNavigationShortcuts } from './navigation-shortcuts'
import { useNewTab, type NewTab } from './new-tab'
import { isEarlierReport, type ReportDraft, type ReportOrigin } from './report-draft'
import { savedScreens } from './screen-actions'
import { paletteItems } from './search'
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
  useShortcut((name) => {
    const opening = { tabId, focusKey: (find?.focusKey ?? 0) + 1 }
    if (name === 'find') setFind(opening)
    // 닫혀 있을 때의 다음, 이전 찾기는 찾기 띠를 연다. 열려 있으면 띠가 옮겨 간다.
    if ((name === 'find-next' || name === 'find-previous') && find?.tabId !== tabId) setFind(opening)
  })
  useEffect(() => () => setFind(null), [tabId])
  const shown = tabId !== null && find?.tabId === tabId ? find : null
  return shown && { focusKey: shown.focusKey, close: () => setFind(null) }
}

/** 캡처와, 오류 제보면 제보 글을 모은다. 열리지 않은 화면은 찍지 않고 글만 만든다. */
async function photograph(withReport: boolean, shows: boolean): Promise<Result<Overlay>> {
  const [shot, report] = await Promise.all([
    shows ? window.hub.takeCapture() : null,
    withReport ? window.hub.getReport() : null
  ])
  if (shot && !shot.ok) return shot
  if (report && !report.ok) return report
  return { ok: true, value: { kind: 'capture', source: shot?.value, report: report?.value } }
}

/** 창이 열리면 사이트 화면이 물러나므로, 먼저 찍은 뒤에 표시하는 창을 연다. */
function useCapture(show: ShowOverlay, run: RunCommand, tab: TabState | null) {
  const draft = useRef<(ReportDraft & { readonly origin: ReportOrigin }) | null>(null)
  const origin = useRef<ReportOrigin | null>(null)
  const screen = { tabId: tab?.id ?? '', url: tab?.url ?? '' }
  const take = (withReport: boolean): void => {
    if (withReport) origin.current = { ...screen, at: Date.now() }
    // 그냥 캡처는 열리지 않은 화면에서도 요청해 안 되는 이유를 알린다.
    const opening = photograph(withReport, !withReport || tab?.loadError == null)
    run(opening)
    opening.then(
      (result) => result.ok && show(result.value),
      () => undefined
    )
  }
  const latest = useRef(take)
  useEffect(() => {
    latest.current = take
  })
  useEffect(
    () => window.hub.onShortcut((name) => name === 'capture' && latest.current(false)),
    []
  )
  return {
    capture: () => take(false),
    /** 작성하던 제보가 있으면 다시 연다. */
    report(): void {
      const kept = draft.current
      if (!kept) return take(true)
      origin.current = kept.origin
      const earlier = isEarlierReport(kept.origin, screen, Date.now())
      show({ kind: 'capture', ...kept, resumed: true, earlier })
    },
    restart(): void {
      draft.current = null
      show(null)
      take(true)
    },
    keep(next: ReportDraft | null): void {
      draft.current = next && origin.current ? { ...next, origin: origin.current } : null
    }
  }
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
    openAccount: (site, accountId) => closeAndRun(window.hub.openAccountTab(site.id, accountId)),
    mover({ site, peers }, step) {
      const ids = moveSite(sites, peers, site.id, step)
      return ids && (() => closeAndRun(window.hub.reorderSites(ids)))
    }
  }
  const openActions: OpenActions = {
    site: (siteId) => closeAndRun(window.hub.openSite(siteId)),
    screen: (screenId) => closeAndRun(window.hub.openScreen(screenId)),
    removeScreen: (screenId) => closeAndRun(window.hub.removeScreen(screenId)),
    ...counterpartActions(state, show, closeAndRun),
    address: (text) => closeAndRun(window.hub.submitAddress(text)),
    split: (target) => closeAndRun(window.hub.openSplit(target))
  }
  // 이름이 맞는 사이트나 화면이 있으면 먼저 고르게 하고, 없으면 바로 웹에서 찾는다.
  const enterAddress = (text: string): void => {
    const items = paletteItems(text, sites, state.screens)
    const isFound = items.at(-1)?.kind === 'web' && items.length > 1
    if (isFound) show({ kind: 'search', query: text.trim() })
    else run(window.hub.submitAddress(text))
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
  onReport(): void
  show: ShowOverlay
}

/** 탭, 주소 줄, 왼쪽 목록. */
function Navigation(props: NavigationProps) {
  const { state, model, commands, run, overlay, newTab, onCapture, onReport, show } = props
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
  const siteId = state.accountsId
  // 세션이 끝나 소개 화면으로 밀려난 사이트를 등록한 주소로 되돌린다. 임시 탭은 앱 홈으로 간다.
  const goHome = (): void => {
    if (!activeSite) return activate(null)
    // 다른 계정의 탭은 그 탭에 머문다. openSite는 내 계정의 원래 탭으로 간다.
    if (activeTab?.account !== undefined) return run(window.hub.goHome())
    run(window.hub.openSite(activeSite.id, activeSite.url))
  }
  const target = activeTab && screenTarget(activeTab, sites, state.screens)
  const showScreen =
    activeTab && target
      ? (): void =>
          show({
            kind: 'screen',
            siteId: target.site.id,
            url: activeTab.url,
            title: activeTab.title,
            saved: target.saved
          })
      : null
  const bookmark = (): void => {
    if (!activeTab) return
    // 등록한 사이트의 화면에서는 그 화면을 바로 가기로 저장한다. 사이트 수정은 오른쪽 클릭 메뉴에 있다.
    if (showScreen) return showScreen()
    const draft = { name: activeTab.title, url: activeTab.url }
    show(activeSite ? { kind: 'form', site: activeSite } : { kind: 'form', site: null, draft })
  }
  const canRegister =
    activeTab?.siteId === null && resolveAddressInput(activeTab.url, sites).kind === 'temp'
  useNavigationShortcuts({
    bar: barTabs(tabs, sites).map(({ id }) => id),
    activeTabId,
    newTab,
    activate,
    openNewTab,
    goHome,
    bookmark,
    showDownloads: () => show({ kind: 'downloads' })
  })
  const accounts = siteId
    ? { open: overlay?.kind === 'accounts', show: () => show({ kind: 'accounts', siteId }) }
    : null
  const prodTarget = activeTab ? prodCounterpart(activeTab, sites) : null
  const openProd =
    prodTarget && prodTarget.kind !== 'none'
      ? (position: PopupPosition) =>
          prodTarget.kind === 'one'
            ? commands.openActions.prod(prodTarget.siteId)
            : show({ kind: 'prod-menu', siteIds: prodTarget.siteIds, position })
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
        onRegister={canRegister ? bookmark : null}
        onOpenProd={openProd}
        screen={showScreen && { saved: target?.saved !== undefined, show: showScreen }}
        accounts={accounts}
        split={split || null}
        onCapture={onCapture}
        onReport={onReport}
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
 * 계정 창은 연 화면을 보는 동안에만 둔다. 탭이나 주소가 바뀌거나 사이트가 지워지면 닫아,
 * 다른 화면 위에 남의 계정이 남지 않게 한다.
 */
function useValidOverlay(accountsId: string | null) {
  const [overlay, setOverlay] = useOverlay()
  const stale = overlay?.kind === 'accounts' && overlay.siteId !== accountsId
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
  const [overlay, setOverlay] = useValidOverlay(state.accountsId)
  const { snapshots, covered } = useSiteSnapshot(overlay !== null)
  const { failure, run } = useCommands()
  const find = useFind(activeTabId)
  const capture = useCapture(setOverlay, run, activeTab)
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
            onCapture={capture.capture}
            onReport={capture.report}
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
            home={
              <Home
                model={model}
                actions={commands.siteActions}
                screens={savedScreens(state.screens, sites)}
                onOpenScreen={commands.openActions.screen}
                onScreenMenu={(screenId, position) =>
                  setOverlay({ kind: 'screen-menu', screenId, position })
                }
                onAdd={add}
              />
            }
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
                screens={state.screens}
                chatSiteId={state.chatSiteId}
                menuActions={commands.menuActions}
                openActions={commands.openActions}
                onImport={() => setOverlay({ kind: 'import' })}
                onDraft={capture.keep}
                onRestartReport={capture.restart}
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
