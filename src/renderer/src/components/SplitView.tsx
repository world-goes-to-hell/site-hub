import { useLayoutEffect, useRef, type PointerEvent, type ReactNode, type RefObject } from 'react'
import type { ContentBounds, TabState } from '../../../shared/ipc-shell'
import type { Site } from '../../../shared/types'
import { placeOf, useStored } from '../hooks'
import { siteLabel } from '../home-model'
import { EnvBadge, withAccount } from './labels'

interface SplitViewProps {
  readonly left: TabState
  readonly right: TabState
  readonly activeTabId: string | null
  readonly sites: readonly Site[]
  onActivate(tabId: string): void
  /** 나란히 보기를 끝내고 이 탭만 본다. */
  onKeep(tabId: string): void
  renderBody(tab: TabState): ReactNode
}

const HALF = 0.5
const SMALLEST = 0.25

function parseRatio(raw: unknown): number {
  return typeof raw === 'number' && raw >= SMALLEST && raw <= 1 - SMALLEST ? raw : HALF
}

/** 움직이는 중에도 흔들리지 않게, 겹쳐 있는 main의 자리에 그 안에서의 위치를 더한다. */
function paneBounds(pane: HTMLElement): ContentBounds | null {
  const main = pane.closest('main')
  const box = pane.offsetParent
  if (!main || !(box instanceof HTMLElement)) return null
  const outer = placeOf(main)
  return {
    x: outer.x + pane.offsetLeft,
    y: outer.y + pane.offsetTop,
    width: pane.offsetWidth,
    height: pane.offsetHeight
  }
}

function usePaneBounds(left: RefObject<HTMLElement | null>, right: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const [first, second] = [left.current, right.current]
    if (!first || !second) return
    const report = (): void => {
      const [a, b] = [paneBounds(first), paneBounds(second)]
      if (a && b) void window.hub.setPaneBounds(a, b)
    }
    report()
    const observer = new ResizeObserver(report)
    observer.observe(first)
    observer.observe(second)
    return () => observer.disconnect()
  }, [left, right])
}

interface PaneHeadProps {
  readonly tab: TabState
  readonly site: Site | undefined
  readonly active: boolean
  onActivate(): void
  onKeep(): void
}

/** 운영 쪽은 머리 전체가 경고 띠다. */
function PaneHead({ tab, site, active, onActivate, onKeep }: PaneHeadProps) {
  const name = withAccount(site ? siteLabel(site) : tab.title || tab.url, tab.account)
  const isProd = tab.screenEnv === 'prod'
  return (
    <header
      className={isProd ? 'pane-head prod-banner' : 'pane-head'}
      data-active={active}
      role={isProd ? 'region' : undefined}
      aria-label={isProd ? '운영 환경 경고' : undefined}
    >
      <button type="button" className="pane-name" aria-pressed={active} onClick={onActivate}>
        {!isProd && <EnvBadge env={tab.screenEnv} />}
        <span className="ellipsis">{name}</span>
        {isProd && <span className="ellipsis pane-warning">운영 환경입니다. 데이터 변경에 주의하세요.</span>}
      </button>
      <button type="button" className="pane-keep" aria-label={`${name} 화면만 보기`} onClick={onKeep}>
        이 화면만 보기
      </button>
    </header>
  )
}

/** 두 탭을 나란히 놓는다. 사이트 화면은 main이 각 칸의 자리에 맞춰 놓는다. */
export function SplitView(props: SplitViewProps) {
  const { left, right, activeTabId, sites, onActivate, onKeep, renderBody } = props
  const [ratio, setRatio] = useStored('split.ratio', parseRatio)
  const box = useRef<HTMLDivElement>(null)
  const panes = { left: useRef<HTMLDivElement>(null), right: useRef<HTMLDivElement>(null) }
  usePaneBounds(panes.left, panes.right)

  const drag = (event: PointerEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !box.current) return
    const { left: start, width } = box.current.getBoundingClientRect()
    setRatio(Math.max(SMALLEST, Math.min(1 - SMALLEST, (event.clientX - start) / width)))
  }
  const pane = (tab: TabState, side: 'left' | 'right') => (
    <section className="pane">
      <PaneHead
        tab={tab}
        site={sites.find(({ id }) => id === tab.siteId)}
        active={tab.id === activeTabId}
        onActivate={() => onActivate(tab.id)}
        onKeep={() => onKeep(tab.id)}
      />
      <div ref={panes[side]} className="pane-body">
        {renderBody(tab)}
      </div>
    </section>
  )
  return (
    <div
      ref={box}
      className="split"
      style={{ gridTemplateColumns: `minmax(0, ${ratio}fr) 6px minmax(0, ${1 - ratio}fr)` }}
    >
      {pane(left, 'left')}
      <div
        className="split-divider"
        title="끌어서 너비 조절, 더블클릭하면 반씩"
        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={drag}
        onDoubleClick={() => setRatio(HALF)}
      />
      {pane(right, 'right')}
    </div>
  )
}
