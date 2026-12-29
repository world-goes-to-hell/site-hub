import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { FindResult } from '../../../shared/ipc-shell'
import { useShortcut } from '../hooks'
import { Icon } from './icons'

interface FindBarProps {
  /** Ctrl+F를 누를 때마다 바뀐다. 이미 열려 있으면 입력칸을 다시 고른다. */
  readonly focusKey: number
  onClose(): void
}

function countText(text: string, result: FindResult | null): string {
  if (!text || !result) return ''
  return result.matches === 0 ? '찾는 글자가 없습니다' : `${result.active} / ${result.matches}`
}

export function FindBar({ focusKey, onClose }: FindBarProps) {
  const [text, setText] = useState('')
  const [result, setResult] = useState<FindResult | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.select(), [focusKey])
  useEffect(() => window.hub.onFindResult(setResult), [])
  useEffect(
    () => () => {
      void window.hub.stopFind()
    },
    []
  )

  const search = (next: string): void => {
    setText(next)
    setResult(null)
    void window.hub.findInPage(next, 'first')
  }
  const move = (step: 'next' | 'previous'): void => {
    if (text) void window.hub.findInPage(text, step)
  }
  useShortcut((name) => {
    if (name === 'find-next') move('next')
    if (name === 'find-previous') move('previous')
  })
  const onKeyDown = (event: KeyboardEvent): void => {
    // 한글을 조합하는 중의 Enter는 글자를 마치는 것이다.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') onClose()
    if (event.key === 'Enter') move(event.shiftKey ? 'previous' : 'next')
  }
  const isEmpty = !result || result.matches === 0

  return (
    <div className="find-bar" role="search" aria-label="페이지에서 찾기" onKeyDown={onKeyDown}>
      <Icon name="search" />
      <input
        ref={ref}
        autoFocus
        value={text}
        placeholder="페이지에서 찾기"
        aria-label="찾을 글자"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => search(event.currentTarget.value)}
      />
      <span role="status">{countText(text, result)}</span>
      <button
        type="button"
        className="icon-button find-previous"
        aria-label="이전 찾기"
        title="이전 찾기  Shift+Enter"
        disabled={isEmpty}
        onClick={() => move('previous')}
      >
        <Icon name="chevron" />
      </button>
      <button
        type="button"
        className="icon-button find-next"
        aria-label="다음 찾기"
        title="다음 찾기  Enter"
        disabled={isEmpty}
        onClick={() => move('next')}
      >
        <Icon name="chevron" />
      </button>
      <button type="button" className="icon-button" aria-label="찾기 닫기" title="찾기 닫기  Esc" onClick={onClose}>
        <Icon name="close" />
      </button>
    </div>
  )
}
