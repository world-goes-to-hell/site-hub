import { useEffect, useState, type KeyboardEvent } from 'react'
import type { BookmarkEntry, BookmarkList } from '../../../shared/types'
import { filterBookmarks, reportMessage, stillSelectable, toImportTarget } from '../import-model'
import { emptyForm, type SiteForm } from '../site-form'
import { EnvBadge } from './labels'
import { ModalDialog } from './ModalDialog'
import { EnvField, GroupField } from './SiteFields'

const READ_FAILED = 'Chrome 북마크 파일을 읽지 못했습니다.'
const IMPORT_FAILED = '북마크를 가져오지 못했습니다. 다시 시도하세요.'

/** 창을 열 때 읽는다. 일부를 가져오지 못하면 다시 읽어 등록 표시를 맞춘다. */
function useBookmarkList(onError: (reason: string) => void) {
  const [list, setList] = useState<BookmarkList | null>(null)
  const load = async (): Promise<BookmarkList | null> => {
    const read = await window.hub.listBookmarks().catch(() => null)
    if (read?.ok) {
      setList(read.value)
      return read.value
    }
    onError(read?.reason ?? READ_FAILED)
    return null
  }
  useEffect(() => {
    void load()
  }, [])
  return { list, load }
}

/** 고른 항목은 주소로 기억한다. 처음에는 아무것도 고르지 않는다. */
function useImport(onDone: () => void) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { list, load } = useBookmarkList(setError)

  const toggle = (url: string, on: boolean): void => {
    const others = [...selected].filter((other) => other !== url)
    setSelected(new Set(on ? [...others, url] : others))
  }
  const submit = async (form: SiteForm): Promise<void> => {
    const target = toImportTarget(form)
    if (!target.ok) return setError(target.reason)
    if (selected.size === 0) return
    setBusy(true)
    setError(null)
    try {
      const done = await window.hub.importBookmarks([...selected], target.value)
      if (!done.ok) return setError(done.reason)
      if (done.value.failed.length === 0) return onDone()
      setError(reportMessage(done.value))
      const next = await load()
      if (next) setSelected((current) => stillSelectable(current, next.items))
    } catch {
      setError(IMPORT_FAILED)
    } finally {
      setBusy(false)
    }
  }
  return { list, selected, busy, error, toggle, submit }
}

interface RowProps {
  readonly item: BookmarkEntry
  readonly checked: boolean
  onToggle(url: string, on: boolean): void
}

function BookmarkRow({ item, checked, onToggle }: RowProps) {
  const { name, url, folder, registered } = item
  return (
    <li>
      <label className={registered ? 'import-row registered' : 'import-row'}>
        <input
          type="checkbox"
          checked={checked}
          disabled={registered !== null}
          onChange={(event) => onToggle(url, event.target.checked)}
        />
        <span className="import-text">
          <strong className="ellipsis">{name}</strong>
          <span className="ellipsis" title={url}>
            {url}
          </span>
          <span className="ellipsis" title={folder}>
            {folder}
          </span>
        </span>
        {registered && (
          <span className="import-registered">
            이미 등록됨 <EnvBadge env={registered} />
          </span>
        )}
      </label>
    </li>
  )
}

interface ListProps {
  readonly items: readonly BookmarkEntry[]
  readonly total: number
  readonly selected: ReadonlySet<string>
  onToggle(url: string, on: boolean): void
}

function BookmarkRows({ items, total, selected, onToggle }: ListProps) {
  if (items.length === 0) {
    const reason = total === 0 ? '가져올 Chrome 북마크가 없습니다.' : '검색한 북마크가 없습니다.'
    return <p className="import-empty">{reason}</p>
  }
  return (
    <ul className="import-list" aria-label="북마크">
      {items.map((item) => (
        <BookmarkRow
          key={item.url}
          item={item}
          checked={selected.has(item.url)}
          onToggle={onToggle}
        />
      ))}
    </ul>
  )
}

interface PickerProps {
  readonly list: BookmarkList | null
  readonly selected: ReadonlySet<string>
  onToggle(url: string, on: boolean): void
}

/** 검색에 가려진 항목도 선택은 유지되므로, 선택한 수는 아래에 따로 보여 준다. */
function BookmarkPicker({ list, selected, onToggle }: PickerProps) {
  const [query, setQuery] = useState('')
  // Enter가 양식을 보내면 찾다가 가져오기가 실행된다.
  const keepOpen = (event: KeyboardEvent): void => {
    if (event.key === 'Enter') event.preventDefault()
  }
  return (
    <>
      <input
        type="search"
        className="import-search"
        data-initial-focus
        aria-label="북마크 검색"
        placeholder="이름, 주소, 폴더로 검색"
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={keepOpen}
      />
      {list === null ? (
        <p className="import-empty">Chrome 북마크를 읽는 중입니다.</p>
      ) : (
        <BookmarkRows
          items={filterBookmarks(query, list.items)}
          total={list.items.length}
          selected={selected}
          onToggle={onToggle}
        />
      )}
      {list !== null && list.unreadable > 0 && (
        <p className="import-note">읽지 못한 북마크 파일이 {list.unreadable}개 있습니다.</p>
      )}
    </>
  )
}

interface ImportDialogProps {
  readonly groups: string[]
  onClose(): void
}

export function ImportDialog({ groups, onClose }: ImportDialogProps) {
  // 그룹과 환경만 쓴다.
  const [form, setForm] = useState(emptyForm)
  const { list, selected, busy, error, toggle, submit } = useImport(onClose)
  const footer = (
    <>
      <span className="import-count" role="status">
        {selected.size}개 선택
      </span>
      <button type="button" disabled={busy} onClick={onClose}>
        취소
      </button>
      <button type="submit" className="primary" disabled={busy || selected.size === 0}>
        가져오기
      </button>
    </>
  )
  return (
    <ModalDialog
      title="Chrome 북마크 가져오기"
      className="dialog-import"
      busy={busy}
      error={error}
      footer={footer}
      onClose={onClose}
      onSubmit={() => void submit(form)}
    >
      <p className="import-note">
        Chrome 북마크에서 고른 항목만 사이트로 등록합니다. Chrome에 저장된 비밀번호는 읽지
        않습니다.
      </p>
      <div className="field-pair">
        <GroupField form={form} groups={groups} onChange={setForm} />
        <EnvField form={form} onChange={setForm} />
      </div>
      <BookmarkPicker list={list} selected={selected} onToggle={toggle} />
    </ModalDialog>
  )
}
