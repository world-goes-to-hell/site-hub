import type { ContextMenuParams } from 'electron'
import { describe, expect, it } from 'vitest'
import { menuEntries, type MenuContext } from './context-menu'

const flags = {
  canUndo: false,
  canCut: false,
  canCopy: false,
  canPaste: false,
  canSelectAll: true
}
const params = (change: object = {}): ContextMenuParams =>
  ({
    linkURL: '',
    srcURL: '',
    mediaType: 'none',
    hasImageContents: false,
    selectionText: '',
    isEditable: false,
    editFlags: flags,
    ...change
  }) as ContextMenuParams
const context: MenuContext = { canGoBack: true, canGoForward: false, linkOpens: null }
const actions = (change: object, from: MenuContext = context): string[] =>
  menuEntries(params(change), from).flatMap((entry) => (entry ? [entry.action] : ['-']))

describe('오른쪽 클릭 메뉴', () => {
  it('빈 곳에서는 이동과 새로고침을 보여 주고, 갈 수 없는 쪽은 누를 수 없다', () => {
    expect(actions({})).toEqual(['back', 'forward', 'reload', '-', 'inspect'])
    const forward = menuEntries(params(), context).find((entry) => entry?.action === 'forward')
    expect(forward?.enabled).toBe(false)
  })

  it('고른 글자는 복사한다', () => {
    expect(actions({ selectionText: '글자' })).toEqual(['copy', '-', 'inspect'])
  })

  it('입력칸에서는 편집 동작을 보여 주고, 할 수 없는 것은 누를 수 없다', () => {
    const editFlags = { ...flags, canPaste: true }
    expect(actions({ isEditable: true, editFlags })).toEqual([
      'undo', '-', 'cut', 'copy', 'paste', 'select-all', '-', 'inspect'
    ])
    const enabled = menuEntries(params({ isEditable: true, editFlags }), context)
      .filter((entry) => entry?.enabled)
      .map((entry) => entry?.action)
    expect(enabled).toEqual(['paste', 'select-all', 'inspect'])
  })

  it('링크는 열리는 곳에 맞는 이름으로 보여 준다', () => {
    const link = { linkURL: 'https://atlas.example.co.kr/a' }
    const labelOf = (linkOpens: MenuContext['linkOpens']): string | undefined =>
      menuEntries(params(link), { ...context, linkOpens })[0]?.label
    expect(actions(link, { ...context, linkOpens: 'tab' })).toEqual([
      'open-link', 'copy-link', '-', 'inspect'
    ])
    expect([labelOf('tab'), labelOf('window')]).toEqual(['새 탭으로 열기', '새 창으로 열기'])
  })

  it('열 수 없는 링크는 주소만 복사한다', () => {
    expect(actions({ linkURL: 'javascript:void 0' })).toEqual(['copy-link', '-', 'inspect'])
  })

  it('이미지는 복사하고, 페이지에 담긴 이미지의 긴 주소는 복사하지 않는다', () => {
    const image = { mediaType: 'image', hasImageContents: true }
    expect(actions({ ...image, srcURL: 'https://atlas.example.co.kr/a.png' })).toEqual([
      'copy-image', 'copy-image-address', '-', 'inspect'
    ])
    expect(actions({ ...image, srcURL: 'data:image/png;base64,AA' })).toEqual([
      'copy-image', '-', 'inspect'
    ])
  })
})
