import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type SyntheticEvent
} from 'react'
import type { Screen } from '../../../shared/screens'
import type { Site } from '../../../shared/types'
import { siteLabel } from '../home-model'
import { fadeAway } from '../motion'
import { paletteItems, type PaletteItem } from '../search'
import { Icon } from './icons'
import { EnvBadge, siteFullName, SiteIcon } from './labels'

interface SearchPaletteProps {
  readonly sites: readonly Site[]
  readonly screens: readonly Screen[]
  readonly initialQuery: string
  onOpenSite(site: Site): void
  onOpenScreen(screenId: string): void
  onOpenAddress(text: string): void
  onClose(): void
}

/** 창을 띄우고 입력칸에 초점을 둔다. 닫으면 열기 전의 초점으로 돌아간다. */
function usePaletteDialog(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    inputRef.current?.focus()
    return () => {
      if (!dialog) return
      fadeAway(dialog, true)
      dialog.close()
    }
  }, [])
  // 막아도 Esc를 거듭 누르면 Chromium이 닫는다. 화면 상태와 어긋나지 않게 맞춘다.
  const syncClosed = (): void => {
    if (ref.current && !ref.current.open) onClose()
  }
  const requestClose = (event: SyntheticEvent): void => {
    event.preventDefault()
    onClose()
  }
  return { ref, inputRef, syncClosed, requestClose }
}

/** 화살표로 고른다. 목록이 바뀌면 처음 항목으로 돌아간다. */
function useSelection(count: number) {
  const [index, setIndex] = useState(0)
  const selected = Math.min(index, Math.max(0, count - 1))
  const onKeyDown = (event: KeyboardEvent): void => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step === 0 || count === 0 || event.nativeEvent.isComposing) return
    event.preventDefault()
    setIndex((selected + step + count) % count)
  }
  return { selected, reset: () => setIndex(0), onKeyDown }
}

function ItemContent({ item }: { readonly item: PaletteItem }) {
  if (item.kind === 'address') {
    return (
      <>
        <Icon name="forward" />
        <span className="palette-name">주소 열기</span>
        <span className="palette-url ellipsis">{item.url}</span>
      </>
    )
  }
  if (item.kind === 'web') {
    return (
      <>
        <Icon name="search" />
        <span className="palette-name">웹에서 검색</span>
        <span className="palette-url ellipsis">{item.text}</span>
      </>
    )
  }
  const { site } = item
  if (item.kind === 'screen') {
    return (
      <>
        <Icon name="star" />
        <span className="palette-name ellipsis">{item.screen.name}</span>
        <span className="palette-url ellipsis">{siteFullName(site)}</span>
        <EnvBadge env={site.env} />
      </>
    )
  }
  return (
    <>
      <SiteIcon site={site} />
      <span className="palette-name ellipsis">{siteLabel(site)}</span>
      <span className="palette-url ellipsis">{site.url}</span>
      <EnvBadge env={site.env} />
    </>
  )
}

interface ResultListProps {
  readonly id: string
  readonly items: readonly PaletteItem[]
  readonly selected: number
  onChoose(item: PaletteItem): void
}

function itemKey(item: PaletteItem): string {
  if (item.kind === 'site') return item.site.id
  return item.kind === 'screen' ? `screen-${item.screen.id}` : item.kind
}

function ResultList({ id, items, selected, onChoose }: ResultListProps) {
  const current = useRef<HTMLLIElement>(null)
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  return (
    <ul id={id} role="listbox" aria-label="검색 결과">
      {items.map((item, index) => (
        <li
          key={itemKey(item)}
          ref={index === selected ? current : undefined}
          id={`${id}-${index}`}
          role="option"
          aria-selected={index === selected}
          // 누를 때 입력칸의 초점을 뺏지 않는다.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChoose(item)}
        >
          <ItemContent item={item} />
        </li>
      ))}
    </ul>
  )
}

export function SearchPalette(props: SearchPaletteProps) {
  const { sites, screens, initialQuery, onOpenSite, onOpenScreen, onOpenAddress, onClose } = props
  const [query, setQuery] = useState(initialQuery)
  const items = paletteItems(query, sites, screens)
  const { selected, reset, onKeyDown } = useSelection(items.length)
  const { ref, inputRef, syncClosed, requestClose } = usePaletteDialog(onClose)
  const listId = useId()

  const choose = (item: PaletteItem): void => {
    if (item.kind === 'site') return onOpenSite(item.site)
    if (item.kind === 'screen') return onOpenScreen(item.screen.id)
    onOpenAddress(item.text)
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (items[selected]) choose(items[selected])
  }
  const change = (value: string): void => {
    setQuery(value)
    reset()
  }
  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="사이트 검색"
      onCancel={requestClose}
      onClose={syncClosed}
      // 바깥(배경)을 누르면 닫는다.
      onClick={(event) => event.target === ref.current && onClose()}
    >
      <form onSubmit={submit}>
        <div className="palette-input">
          <Icon name="search" />
          <input
            ref={inputRef}
            role="combobox"
            aria-label="사이트 검색 또는 주소 입력"
            aria-expanded={items.length > 0}
            aria-controls={listId}
            aria-activedescendant={items.length > 0 ? `${listId}-${selected}` : undefined}
            placeholder="사이트 이름, 검색어 또는 주소 입력"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => change(event.target.value)}
            onKeyDown={onKeyDown}
          />
        </div>
        <ResultList id={listId} items={items} selected={selected} onChoose={choose} />
        {items.length === 0 && <p className="palette-empty">일치하는 사이트가 없습니다.</p>}
      </form>
    </dialog>
  )
}
