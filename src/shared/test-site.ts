import type { Site } from './types'

/** 테스트 픽스처. 따로 주지 않으면 scope는 url의 경로(끝의 '/' 제거, 루트는 '/')다. */
export function testSite(id: string, url: string, overrides: Partial<Site> = {}): Site {
  return {
    id,
    name: id,
    url,
    scope: new URL(url).pathname.replace(/\/+$/, '') || '/',
    project: null,
    env: 'common',
    favorite: false,
    color: 'navy',
    autoOpen: false,
    notify: false,
    order: 0,
    ...overrides
  }
}
