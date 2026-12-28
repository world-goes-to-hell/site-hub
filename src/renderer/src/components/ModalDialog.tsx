import { useId, useLayoutEffect, useRef, type ReactNode, type SyntheticEvent } from 'react'
import { fadeAway } from '../motion'
import { Icon } from './icons'

interface ModalDialogProps {
  readonly title: string
  readonly className?: string
  /** 저장이나 삭제가 진행 중이면 닫지 않는다. */
  readonly busy: boolean
  /** 본문 아래에 고정되는 오류 문구. */
  readonly error: string | null
  readonly footer: ReactNode
  readonly children: ReactNode
  onClose(): void
  onSubmit(): void
}

function useModal(busy: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    dialog?.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
    return () => {
      if (!dialog) return
      fadeAway(dialog, true)
      dialog.close()
    }
  }, [])
  // 막아도 Esc를 거듭 누르면 Chromium이 닫는다. 화면 상태와 어긋나지 않게 맞춘다.
  const syncClosed = (): void => {
    if (!ref.current || ref.current.open) return
    if (busy) ref.current.showModal()
    else onClose()
  }
  return { ref, syncClosed }
}

/** 처음 초점을 둘 요소에 data-initial-focus를 붙인다. 닫으면 열기 전의 초점으로 돌아간다. */
export function ModalDialog(props: ModalDialogProps) {
  const { title, className = '', busy, error, footer, children, onClose, onSubmit } = props
  const { ref, syncClosed } = useModal(busy, onClose)
  const titleId = useId()

  const requestClose = (event: SyntheticEvent): void => {
    event.preventDefault()
    if (!busy) onClose()
  }
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault()
    if (!busy) onSubmit()
  }
  return (
    <dialog
      ref={ref}
      className={`dialog ${className}`}
      aria-labelledby={titleId}
      onCancel={requestClose}
      onClose={syncClosed}
    >
      <form onSubmit={submit} noValidate aria-busy={busy}>
        <header>
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-button" aria-label="창 닫기" onClick={requestClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="dialog-body">{children}</div>
        {error !== null && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
        <footer>{footer}</footer>
      </form>
    </dialog>
  )
}
