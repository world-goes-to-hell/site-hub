import { useEffect, useRef, useState } from 'react'

/**
 * 새 탭은 앱 화면에만 있다. 홈 화면을 보여 주고, 무언가를 열면 그 화면의 탭에 자리를 넘긴다.
 * none: 없다. kept: 탭 줄에 있지만 다른 것을 본다. selected: 새 탭을 골랐다.
 */
export type NewTabStatus = 'none' | 'kept' | 'selected'

export function leaveNewTab(status: NewTabStatus): NewTabStatus {
  return status === 'none' ? 'none' : 'kept'
}

/** 고른 새 탭(홈)에서 화면이 열리면 새 탭은 할 일을 마쳤다. */
export function afterActiveChange(
  status: NewTabStatus,
  before: string | null,
  now: string | null
): NewTabStatus {
  return status === 'selected' && before === null && now !== null ? 'none' : status
}

export interface NewTab {
  /** 탭 줄에 새 탭이 있다. */
  readonly open: boolean
  /** 지금 새 탭을 보고 있다. */
  readonly active: boolean
  /** 고를 때마다 바뀐다. 주소 입력칸에 초점을 다시 준다. */
  readonly focusKey: number
  select(): void
  leave(): void
  close(): void
}

export function useNewTab(activeTabId: string | null): NewTab {
  const [status, setStatus] = useState<NewTabStatus>('none')
  const [focusKey, setFocusKey] = useState(0)
  const before = useRef(activeTabId)
  useEffect(() => {
    const previous = before.current
    before.current = activeTabId
    setStatus((current) => afterActiveChange(current, previous, activeTabId))
  }, [activeTabId])
  return {
    open: status !== 'none',
    active: status === 'selected' && activeTabId === null,
    focusKey,
    select() {
      setStatus('selected')
      setFocusKey((key) => key + 1)
    },
    leave: () => setStatus(leaveNewTab),
    close: () => setStatus('none')
  }
}
