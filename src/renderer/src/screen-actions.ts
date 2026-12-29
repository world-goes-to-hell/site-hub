import type { Screen } from '../../shared/screens'
import type { Site } from '../../shared/types'

/** 저장한 화면과 그 사이트. */
export interface SavedScreen {
  readonly screen: Screen
  readonly site: Site
}

/** 사이트가 없어진 바로 가기는 뺀다. */
export function savedScreens(
  screens: readonly Screen[],
  sites: readonly Site[]
): readonly SavedScreen[] {
  return screens.flatMap((screen) => {
    const site = sites.find(({ id }) => id === screen.siteId)
    return site ? [{ screen, site }] : []
  })
}
