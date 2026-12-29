import { useId, useState } from 'react'
import { SCREEN_LIMITS, type Screen } from '../../../shared/screens'
import type { Result, Site } from '../../../shared/types'
import { SiteTarget } from './labels'
import { ModalDialog } from './ModalDialog'

interface ScreenDialogProps {
  readonly site: Site
  /** 저장할 화면의 주소. */
  readonly url: string
  /** 이름 입력칸에 채워 둘 값. */
  readonly title: string
  /** 이미 저장한 화면이면 그 바로 가기. */
  readonly saved?: Screen
  onClose(): void
}

/** 요청을 보내고, 되면 창을 닫고 안 되면 이유를 보여 준다. */
function useSubmit(onClose: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (request: () => Promise<Result<unknown>>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await request()
      if (result.ok) return onClose()
      setError(result.reason)
    } catch {
      setError('바로 가기를 처리하지 못했습니다. 다시 시도하세요.')
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, submit: (request: () => Promise<Result<unknown>>) => void submit(request) }
}

export function ScreenDialog({ site, url, title, saved, onClose }: ScreenDialogProps) {
  const [name, setName] = useState((saved?.name ?? title).slice(0, SCREEN_LIMITS.name))
  const { busy, error, submit } = useSubmit(onClose)
  const nameId = useId()
  const save = (): void =>
    submit(() => window.hub.saveScreen({ siteId: site.id, url, name: name.trim() }))
  return (
    <ModalDialog
      title={saved ? '화면 바로 가기 수정' : '화면 바로 가기 저장'}
      className="dialog-confirm"
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          {saved && (
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => submit(() => window.hub.removeScreen(saved.id))}
            >
              삭제
            </button>
          )}
          <button type="button" disabled={busy} onClick={onClose}>
            취소
          </button>
          <button type="submit" className="primary" disabled={busy || name.trim() === ''}>
            저장
          </button>
        </>
      }
    >
      <SiteTarget site={site} />
      <div className="field">
        <label htmlFor={nameId}>이름</label>
        <input
          id={nameId}
          data-initial-focus
          value={name}
          maxLength={SCREEN_LIMITS.name}
          autoComplete="off"
          spellCheck={false}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <p className="dialog-url">{url}</p>
    </ModalDialog>
  )
}
