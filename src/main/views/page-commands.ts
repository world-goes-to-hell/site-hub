import type { WebContents } from 'electron'
import { nextZoom, type ZoomStep } from '../../shared/zoom'
import { savePage, showSource } from '../page-files'
import { webUrlOf } from './site-contents'

/** 탭, 팝업, 빠른 채팅의 화면에서 똑같이 동작하는 명령. */
export type PageCommand =
  | 'reload'
  | 'hard-reload'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'devtools'
  | 'back'
  | 'forward'
  | 'stop'
  | 'print'
  | 'save'
  | 'view-source'

export interface ZoomDeps {
  /** 저장해 둔 배율. 바꾼 적이 없으면 null. */
  saved(siteId: string): number | null
  save(siteId: string, factor: number): void
  changed(): void
}

export interface PageCommands {
  run(contents: WebContents, siteId: string | null, command: PageCommand): void
  /** 저장한 배율을 되살리고, Ctrl을 누른 채 휠을 굴리면 배율을 바꾼다. */
  watch(contents: WebContents, siteId: string | null): void
}

const ZOOM_STEPS: Readonly<Partial<Record<PageCommand, ZoomStep>>> = {
  'zoom-in': 'in',
  'zoom-out': 'out',
  'zoom-reset': 'reset'
}

function print(contents: WebContents, onNotice: (notice: string) => void): void {
  contents.print({}, (printed, reason) => {
    // 인쇄 창에서 취소한 것은 알리지 않는다.
    if (!printed && !/cancel/i.test(reason)) onNotice('인쇄하지 못했습니다.')
  })
}

function viewSource(contents: WebContents, onNotice: (notice: string) => void): void {
  const url = webUrlOf(contents)
  if (url) showSource(contents, url, onNotice)
}

export function createPageCommands(
  { saved, save, changed }: ZoomDeps,
  onNotice: (notice: string) => void
): PageCommands {
  const zoom = (contents: WebContents, siteId: string | null, step: ZoomStep): void => {
    const factor = nextZoom(contents.getZoomFactor(), step)
    contents.setZoomFactor(factor)
    if (siteId !== null) save(siteId, factor)
    changed()
  }

  return {
    run(contents, siteId, command) {
      const step = ZOOM_STEPS[command]
      if (step) zoom(contents, siteId, step)
      else if (command === 'devtools') {
        if (contents.isDevToolsOpened()) contents.closeDevTools()
        else contents.openDevTools({ mode: 'detach' })
      } else if (command === 'hard-reload') contents.reloadIgnoringCache()
      else if (command === 'back') contents.navigationHistory.goBack()
      else if (command === 'forward') contents.navigationHistory.goForward()
      else if (command === 'stop') contents.stop()
      else if (command === 'print') print(contents, onNotice)
      else if (command === 'save') void savePage(contents, onNotice)
      else if (command === 'view-source') viewSource(contents, onNotice)
      else contents.reload()
    },
    watch(contents, siteId) {
      contents.on('zoom-changed', (_event, direction) => zoom(contents, siteId, direction))
      // Chromium은 배율을 주소의 호스트마다 따로 둔다. 다른 호스트로 옮겨 가면 다시 맞춘다.
      contents.on('did-navigate', () => {
        if (siteId === null) return
        const factor = saved(siteId) ?? 1
        if (contents.getZoomFactor() !== factor) contents.setZoomFactor(factor)
      })
    }
  }
}
