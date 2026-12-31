import type { Access } from './policy'

/** Accessibility.getFullAXTree가 주는 노드에서 쓰는 부분. */
export interface AXNode {
  readonly nodeId: string
  readonly backendDOMNodeId?: number
  readonly ignored?: boolean
  readonly role?: { readonly value?: unknown }
  readonly name?: {
    readonly value?: unknown
    /** 이름을 정할 때 본 것들. 쓰지 않은 것도 있다. */
    readonly sources?: readonly { readonly type: string; readonly value?: { readonly value?: unknown } }[]
  }
  readonly value?: { readonly value?: unknown }
  readonly properties?: readonly { readonly name: string; readonly value: { readonly value?: unknown } }[]
  readonly childIds?: readonly string[]
}

export interface FrameNodes {
  /** 문서마다 다르다. 같은 frame이라도 새 문서를 열면 바뀐다. */
  readonly key: string
  readonly access: Access
  readonly ax: readonly AXNode[]
  /** 누를 수 있는 DOM 노드와 그 안의 글자. */
  readonly clickable: ReadonlyMap<number, string>
  /** 머리글 영역에 있는 행. */
  readonly headers?: ReadonlySet<number>
  /** 규칙으로 막은 것이 아니라, 바뀌는 중이라 읽지 못했다. */
  readonly isUnread?: boolean
}

export interface Element {
  readonly ref: string
  readonly frameKey: string
  readonly nodeId: number
  readonly role: string
  readonly name: string
  /** 표의 행 안에 있으면 그 행의 ref. */
  readonly row?: string
}

export interface Page {
  readonly lines: readonly string[]
  readonly elements: readonly Element[]
  /** 화면에 보이는 글자. 입력칸의 값과 고를 수 있는 항목은 넣지 않는다. */
  readonly texts: readonly string[]
  readonly tables: readonly Table[]
  /** 최상위 화면을 읽을 수 없다. */
  readonly isBlocked: boolean
  /** 읽지 못한 화면이 있어, 없는 것을 없다고 할 수 없다. */
  readonly isPartial: boolean
}

/** 표 하나. rows는 머리글을 뺀 행 수다. */
export interface Table extends Element {
  readonly rows: number
  /** 머리글을 뺀 행의 ref. 차례대로다. */
  readonly rowRefs: readonly string[]
}

interface Item {
  readonly line: string
  readonly text?: string
  readonly element?: Element
  /** 행이면 있고, 머리글 행이면 false다. */
  readonly isRow?: boolean
  /** 행을 이미 센 표. */
  readonly table?: Table
}

/** 읽을 수 없는 화면이 있던 자리. */
export const BLOCKED_LINE = '막힌 화면'
const MASK = '***'
const LINE_LIMIT = 300
const OPTION_LIMIT = 30
/** 이보다 짧은 비밀번호를 글자마다 가리면 화면을 읽을 수 없다. 값 전체가 같을 때만 가린다. */
const MIN_SECRET = 4
/** 숫자로 된 이보다 짧은 비밀번호는 금액이나 번호의 일부와 겹치기 쉽다. */
const LONG_NUMBER = 8

/** 이름이 안의 글자를 대신하는 요소. 안쪽은 따로 적지 않는다. */
const LEAVES: ReadonlySet<string> = new Set([
  'button',
  'checkbox',
  'combobox',
  'ComboBoxGrouping',
  'ComboBoxMenuButton',
  'ComboBoxSelect',
  'DisclosureTriangle',
  'heading',
  'image',
  'img',
  'link',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'popUpButton',
  'PopUpButton',
  'progressbar',
  'radio',
  'searchbox',
  'slider',
  'spinbutton',
  'switch',
  'tab',
  'textbox'
])
/** 줄을 적고 안쪽도 이어서 적는 요소. */
const BRANCHES: ReadonlySet<string> = new Set(['alert', 'alertdialog', 'dialog', 'status', 'treeitem'])
/** 이름을 적은 뒤, 안에 든 조작할 요소를 이어서 적는 요소. */
const HOLDERS: ReadonlySet<string> = new Set(['heading', 'tab', 'link', 'option', 'menuitem'])
const INTERACTIVE: ReadonlySet<string> = new Set([
  ...['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'searchbox', 'spinbutton'],
  ...['combobox', 'ComboBoxGrouping', 'ComboBoxMenuButton', 'ComboBoxSelect']
])
const TABLES: ReadonlySet<string> = new Set(['table', 'grid', 'treegrid', 'LayoutTable'])
const ROWS: ReadonlySet<string> = new Set(['row', 'LayoutTableRow'])
const CELL = /cell$|^(?:column|row)header$/i
/** 문장 안에 끼어 있어, 앞뒤 글자와 이어 붙이는 요소. */
const INLINE: ReadonlySet<string> = new Set([
  'StaticText',
  'strong',
  'emphasis',
  'mark',
  'code',
  'time',
  'subscript',
  'superscript'
])

const isInline = (node: AXNode): boolean => INLINE.has(roleOf(node))
const roleOf = (node: AXNode): string => String(node.role?.value ?? '')
const squash = (text: string): string => text.replace(/\s+/g, ' ').trim()
const cut = (text: string): string => text.slice(0, LINE_LIMIT)
/** 빈 label로 감싼 입력칸은 이름이 비므로, 화면에 보이는 안내 글자를 쓴다. */
const hintOf = (node: AXNode): unknown =>
  node.name?.sources?.find(({ type, value }) => type === 'placeholder' && value?.value)?.value?.value
const nameOf = (node: AXNode): string =>
  squash(String(node.name?.value ?? '')) || squash(String(hintOf(node) ?? ''))
const has = (node: AXNode, property: string): boolean =>
  node.properties?.some(({ name, value }) => name === property && value.value === true) ?? false

function maskOne(text: string, secret: string): string {
  if (secret.length < MIN_SECRET) return text === secret ? MASK : text
  const isShortNumber = secret.length < LONG_NUMBER && /^\d+$/.test(secret)
  return text.replaceAll(isShortNumber ? new RegExp(`(?<!\\d)${secret}(?!\\d)`, 'g') : secret, MASK)
}

export function maskSecrets(text: string, secrets: readonly string[]): string {
  return [...secrets]
    .filter(Boolean)
    // 다른 꼴의 일부를 먼저 가리면 나머지가 남는다.
    .sort((a, b) => b.length - a.length)
    .reduce(maskOne, text)
}

/** 비밀번호 칸의 값은 브라우저가 점으로 바꿔 주지만, 길이도 알리지 않는다. */
export const isProtected = (node: AXNode): boolean =>
  has(node, 'protected') || /^[•●*]+$/.test(String(node.value?.value ?? ''))

function rowsOf(items: readonly Item[]): Pick<Table, 'rows' | 'rowRefs'> {
  const rowRefs = items.flatMap(({ isRow, element }) => (isRow && element ? [element.ref] : []))
  return { rows: rowRefs.length, rowRefs }
}

class FrameReader {
  private readonly nodes: ReadonlyMap<string, AXNode>
  private readonly secrets: readonly string[]

  constructor(
    private readonly frame: FrameNodes,
    secrets: readonly string[]
  ) {
    this.nodes = new Map(frame.ax.map((node) => [node.nodeId, node]))
    // 칸을 담은 요소의 이름에는 칸의 값이 들어 있을 수 있다.
    const values = frame.ax.filter(isProtected).map((node) => String(node.value?.value ?? ''))
    this.secrets = [...secrets, ...values.flatMap((value) => [value, squash(value)])]
  }

  read(): Item[] {
    const known = new Set(this.frame.ax.map((node) => node.backendDOMNodeId))
    const extra = [...this.frame.clickable].filter(([id]) => !known.has(id))
    return [
      ...(this.frame.ax[0] ? this.walkKids(this.frame.ax[0], '') : []),
      ...extra.flatMap(([id, name]) => this.element(id, 'clickable', squash(name)))
    ]
  }

  private kids(node: AXNode): AXNode[] {
    return (node.childIds ?? []).flatMap((id) => this.nodes.get(id) ?? [])
  }

  /** 화면에 뜻이 없는 노드는 건너뛰고 그 안의 것을 준다. */
  private shownKids(node: AXNode): AXNode[] {
    return this.kids(node).flatMap((kid) => (kid.ignored ? this.shownKids(kid) : [kid]))
  }

  /** 안에 든 글자를 모두 잇는다. */
  private textOf(node: AXNode): string {
    if (roleOf(node) === 'StaticText') return String(node.name?.value ?? '')
    const kids = this.kids(node)
    if (isProtected(node)) return node.value?.value ? MASK : ''
    return kids.map((kid) => this.textOf(kid)).join(kids.every(isInline) ? '' : ' ')
  }

  private label(node: AXNode): string {
    return nameOf(node) || squash(this.textOf(node))
  }

  private hidden(text: string): string {
    return maskSecrets(text, this.secrets)
  }

  private element(id: number | undefined, role: string, rawName: string, tail = ''): Item[] {
    if (id === undefined) return []
    const full = this.hidden(rawName)
    const name = full.slice(0, LINE_LIMIT)
    const ref = `${this.frame.key}e${id}`
    const element = { ref, frameKey: this.frame.key, nodeId: id, role, name }
    return [{ line: `${ref} ${role} "${name}"${tail}`, text: full, element }]
  }

  /** 자식을 차례로 적는다. 이어진 글자는 한 줄로 합친다. covered는 바깥 줄에 이미 적은 글자다. */
  private walkKids(node: AXNode, covered: string): Item[] {
    const groups = this.kids(node).reduce<readonly AXNode[][]>((done, kid) => {
      const last = done.at(-1)
      return last && isInline(last[0]) && isInline(kid)
        ? [...done.slice(0, -1), [...last, kid]]
        : [...done, [kid]]
    }, [])
    return groups.flatMap((group) =>
      isInline(group[0]) ? this.plain(group, covered) : this.walk(group[0], covered)
    )
  }

  private plain(group: readonly AXNode[], covered: string): Item[] {
    const text = squash(group.map((node) => this.textOf(node)).join(''))
    // 문장 안의 링크처럼 글자가 아닌 것은 따로 적는다.
    const inner = group.flatMap((node) => this.nonText(node, `${covered} ${text}`))
    if (!text || covered.includes(text)) return inner
    const shown = this.hidden(text)
    return [{ line: `text "${shown.slice(0, LINE_LIMIT)}"`, text: shown }, ...inner]
  }

  private nonText(node: AXNode, covered: string): Item[] {
    return roleOf(node) === 'StaticText' ? [] : this.walkKids(node, covered)
  }

  private walk(node: AXNode, covered: string): Item[] {
    const role = roleOf(node)
    const id = node.backendDOMNodeId
    if (!node.ignored) {
      if (LEAVES.has(role)) return [...this.leaf(node, role), ...this.inner(node, role)]
      if (TABLES.has(role)) return this.table(node, covered)
      if (ROWS.has(role)) return this.row(node, covered)
      if (BRANCHES.has(role) || this.isFocusable(node, role)) {
        const name = this.label(node)
        return [...this.element(id, role, name), ...this.walkKids(node, `${covered} ${cut(name)}`)]
      }
    }
    const clickable = id === undefined ? undefined : this.frame.clickable.get(id)
    if (clickable === undefined) return this.walkKids(node, covered)
    const name = squash(clickable) || this.label(node)
    return [
      ...this.element(id, 'clickable', name),
      ...this.walkKids(node, `${covered} ${cut(name)}`)
    ]
  }

  private inner(node: AXNode, role: string): Item[] {
    if (!HOLDERS.has(role)) return []
    return this.walkKids(node, '').filter(({ element }) => INTERACTIVE.has(element?.role ?? ''))
  }

  /** 행이 없으면 화면 배치에 쓴 표다. */
  private table(node: AXNode, covered: string): Item[] {
    const items = this.walkKids(node, covered)
    const own = items.filter(({ isRow, table }) => isRow !== undefined && !table)
    const [head] = own.length > 0 ? this.element(node.backendDOMNodeId, 'table', nameOf(node)) : []
    if (!head?.element) return items
    const table = { ...head.element, ...rowsOf(own) }
    return [
      { ...head, line: `${head.line} ${table.rows}행`, table },
      ...items.map((item) => (own.includes(item) ? { ...item, table } : item))
    ]
  }

  private isFocusable(node: AXNode, role: string): boolean {
    return has(node, 'focusable') && !/^(?:RootWebArea|Iframe|table|grid|LayoutTable)$/.test(role)
  }

  private leaf(node: AXNode, role: string): Item[] {
    const raw = String(node.value?.value ?? '')
    const value = isProtected(node) ? MASK : this.hidden(squash(raw))
    const states = ['checked', 'selected', 'expanded', 'disabled'].flatMap((state) => {
      const found = node.properties?.find(({ name }) => name === state)?.value.value
      return found === true || found === 'true' ? [` (${state})`] : []
    })
    const tail = `${raw ? ` = "${value.slice(0, LINE_LIMIT)}"` : ''}${this.options(node)}${states.join('')}`
    // 입력칸의 안쪽 글자는 값이므로 이름으로 쓰지 않는다.
    const name = raw ? nameOf(node) : this.label(node)
    return this.element(node.backendDOMNodeId, role, name, tail)
  }

  private options(node: AXNode): string {
    const popup = this.shownKids(node).find((kid) => roleOf(kid) === 'MenuListPopup')
    if (!popup) return ''
    const names = this.shownKids(popup)
      .flatMap((kid) => (roleOf(kid) === 'group' ? this.shownKids(kid) : [kid]))
      .map((kid) => this.hidden(nameOf(kid)))
    const more = names.length > OPTION_LIMIT ? ', …' : ''
    return ` [${names.slice(0, OPTION_LIMIT).join(', ')}${more}]`
  }

  private row(node: AXNode, covered: string): Item[] {
    const cells = this.shownKids(node).filter((kid) => CELL.test(roleOf(kid)))
    // 화면 배치에 쓴 표의 행에는 다른 표나 화면 전체가 들어 있다.
    if (cells.length < 2 || this.holdsRow(node)) return this.walkKids(node, covered)
    const isHeader =
      cells.every((cell) => roleOf(cell) === 'columnheader') ||
      this.frame.headers?.has(node.backendDOMNodeId ?? -1) === true
    const names = cells.map((cell) => squash(this.textOf(cell)) || nameOf(cell))
    const role = isHeader ? 'header' : 'row'
    const [item] = this.element(node.backendDOMNodeId, role, names.join(' | '))
    const shown = cut(names.join(' | ')).split(' | ').join(' ')
    const inner = cells.flatMap((cell) => this.walk(cell, shown))
    if (!item?.element) return inner
    const { ref, name } = item.element
    const held = inner.map((each) =>
      each.element && !each.element.row ? { ...each, element: { ...each.element, row: ref } } : each
    )
    return [{ ...item, line: `${ref} ${role} ${name}`, isRow: !isHeader }, ...held]
  }

  private holdsRow(node: AXNode): boolean {
    return this.kids(node).some((kid) => ROWS.has(roleOf(kid)) || this.holdsRow(kid))
  }
}

/** 표에 담기지 않은 행이 있으면, 화면의 그런 행을 모아 표 하나로 친다. */
function tablesOf(items: readonly Item[]): readonly Table[] {
  const known = [...new Set(items.flatMap(({ table }) => table ?? []))]
  const loose = items.filter(({ isRow, table }) => isRow !== undefined && !table)
  const [first] = loose
  if (!first?.element) return known
  return [...known, { ...first.element, role: 'table', name: '', ...rowsOf(loose) }]
}

export function buildPage(frames: readonly FrameNodes[], secrets: readonly string[]): Page {
  const items = frames.flatMap((frame): Item[] =>
    frame.access === 'none' ? [{ line: BLOCKED_LINE }] : new FrameReader(frame, secrets).read()
  )
  return {
    lines: items.map(({ line }) => line),
    elements: items.flatMap(({ element }) => element ?? []),
    texts: items.flatMap(({ text }) => text || []),
    tables: tablesOf(items),
    isBlocked: frames[0]?.access === 'none',
    isPartial: frames.some(({ isUnread }) => isUnread === true)
  }
}
