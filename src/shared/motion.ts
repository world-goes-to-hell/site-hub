import type { ContentBounds } from './ipc-shell'

// 앱 화면과 사이트 화면이 함께 움직이도록 시간과 속도를 같이 쓴다.

/** 목록이나 띠가 바뀌어 사이트 화면이 밀리는 시간. */
export const SLIDE_MS = 220
/** 탭을 바꾼 화면이 올라오는 시간과 거리. */
export const RISE_MS = 180
export const RISE_PX = 10
/** 창과 메뉴가 사라지는 시간. */
export const EXIT_MS = 100
/** easeOut과 같은 곡선. styles.css의 --ease와 맞춘다. */
export const EASE_OUT_CSS = 'cubic-bezier(0.165, 0.84, 0.44, 1)'

export const easeOut = (progress: number): number => 1 - (1 - progress) ** 4

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1

/**
 * 오른쪽 아래는 그대로이고 왼쪽이나 위만 바뀌었다. 목록을 접거나 띠가 생긴 경우다.
 * 창 크기를 바꾸는 중에는 늦게 따라오지 않도록 바로 놓는다.
 */
export function slides(from: ContentBounds, to: ContentBounds): boolean {
  if ([from, to].some(({ width, height }) => width <= 0 || height <= 0)) return false
  if (!near(from.x + from.width, to.x + to.width)) return false
  if (!near(from.y + from.height, to.y + to.height)) return false
  return !near(from.x, to.x) || !near(from.y, to.y)
}

/** 움직이는 동안에는 큰 쪽 크기를 써서 빈틈을 막고, 페이지는 한 번만 다시 배치되게 한다. */
export function slideFrame(from: ContentBounds, to: ContentBounds, progress: number): ContentBounds {
  if (progress >= 1) return to
  const left = 1 - easeOut(progress)
  return {
    x: Math.round(to.x + (from.x - to.x) * left),
    y: Math.round(to.y + (from.y - to.y) * left),
    width: Math.max(from.width, to.width),
    height: Math.max(from.height, to.height)
  }
}
