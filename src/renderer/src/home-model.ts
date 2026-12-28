import type { Env, Site } from '../../shared/types'

export interface EnvRow {
  env: Env
  sites: Site[]
}

export interface ProjectGroup {
  name: string
  rows: EnvRow[]
}

export interface HomeModel {
  favorites: Site[]
  common: Site[]
  projects: ProjectGroup[]
}

export const ENV_ORDER: readonly Env[] = ['dev', 'prod', 'common']

function envRows(sites: readonly Site[]): EnvRow[] {
  return ENV_ORDER.map((env) => ({ env, sites: sites.filter((site) => site.env === env) })).filter(
    (row) => row.sites.length > 0
  )
}

/** 등록한 프로젝트 이름. 먼저 나온 사이트의 순서를 따른다. */
export function projectNames(sites: readonly Site[]): string[] {
  const names = [...sites]
    .sort((x, y) => x.order - y.order)
    .flatMap((site) => (site.project === null ? [] : [site.project]))
  return [...new Set(names)]
}

export function buildHomeModel(sites: readonly Site[]): HomeModel {
  const ordered = [...sites].sort((x, y) => x.order - y.order)
  return {
    favorites: ordered.filter((site) => site.favorite),
    common: ordered.filter((site) => site.project === null),
    projects: projectNames(ordered).map((name) => ({
      name,
      rows: envRows(ordered.filter((site) => site.project === name))
    }))
  }
}

/** 화면에 함께 보이는 묶음(peers) 안의 이웃과 자리를 바꾼 전체 id 순서. 옮길 수 없으면 null. */
export function moveSite(
  sites: readonly Site[],
  peers: readonly Site[],
  id: string,
  step: -1 | 1
): string[] | null {
  const index = peers.findIndex((site) => site.id === id)
  const neighbor = index < 0 ? undefined : peers[index + step]
  if (!neighbor) return null
  const swapped = new Map([
    [id, neighbor.id],
    [neighbor.id, id]
  ])
  return sites.map((site) => swapped.get(site.id) ?? site.id)
}

/** from 자리의 항목을 to 자리로 옮긴 새 목록. */
function moved(list: readonly string[], from: number, to: number): string[] {
  const rest = list.filter((_, index) => index !== from)
  return [...rest.slice(0, to), list[from], ...rest.slice(to)]
}

/** members가 차지하던 자리에 next를 차례로 넣은 전체 id 순서. 나머지는 제자리다. */
function refill(
  ordered: readonly Site[],
  members: ReadonlySet<string>,
  next: readonly string[]
): string[] {
  const slots = ordered.flatMap((site, index) => (members.has(site.id) ? [index] : []))
  return ordered.map((site, index) => (members.has(site.id) ? next[slots.indexOf(index)] : site.id))
}

const byOrder = (sites: readonly Site[]): Site[] => [...sites].sort((x, y) => x.order - y.order)

function swapped(list: readonly string[], from: number, to: number): string[] {
  return list.map((item, index) => (index === from ? list[to] : index === to ? list[from] : item))
}

/** 묶음(peers) 안에서 두 사이트의 순서를 arrange로 바꾼 전체 id 순서. 같은 묶음이 아니면 null. */
function arrangePeers(arrange: typeof moved) {
  return (
    sites: readonly Site[],
    peers: readonly Site[],
    id: string,
    targetId: string
  ): string[] | null => {
    const ids = peers.map((site) => site.id)
    const from = ids.indexOf(id)
    const to = ids.indexOf(targetId)
    if (from < 0 || to < 0 || from === to) return null
    return refill(byOrder(sites), new Set(ids), arrange(ids, from, to))
  }
}

/** 목록용. 끌어다 놓은 사이트를 그 자리에 끼워 넣고 사이의 것은 한 칸씩 밀린다. */
export const dropSite = arrangePeers(moved)

/** 카드용. 끌어다 놓은 사이트와 그 자리의 사이트를 맞바꾼다. */
export const swapSite = arrangePeers(swapped)

/** 프로젝트 폴더를 옮긴 전체 id 순서. 폴더의 순서는 사이트 순서에서 나오므로 사이트를 옮긴다. */
export function dropProject(
  sites: readonly Site[],
  name: string,
  targetName: string
): string[] | null {
  const ordered = byOrder(sites)
  const names = projectNames(ordered)
  const from = names.indexOf(name)
  const to = names.indexOf(targetName)
  if (from < 0 || to < 0 || from === to) return null
  const grouped = moved(names, from, to).flatMap((project) =>
    ordered.filter((site) => site.project === project).map((site) => site.id)
  )
  return refill(ordered, new Set(grouped), grouped)
}

/** 프로젝트 밖에서 부르는 이름. '홈페이지'만으로는 어느 프로젝트인지 알 수 없다. */
export function siteLabel({ name, project }: Site): string {
  return project === null || name.includes(project) ? name : `${project} ${name}`
}
