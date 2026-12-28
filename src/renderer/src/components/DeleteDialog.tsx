import { useState } from 'react'
import type { Site } from '../../../shared/types'
import { siteFullName, SiteTarget } from './labels'
import { ModalDialog } from './ModalDialog'

interface DeleteDialogProps {
  readonly site: Site
  onClose(): void
}

export function DeleteDialog({ site, onClose }: DeleteDialogProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const remove = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const removed = await window.hub.deleteSite(site.id)
      if (removed.ok) return onClose()
      setError(removed.reason)
    } catch {
      setError('사이트를 삭제하지 못했습니다. 다시 시도하세요.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <ModalDialog
      title={`${siteFullName(site)} 사이트를 삭제할까요?`}
      className="dialog-confirm"
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={() => void remove()}
      footer={
        <>
          <button type="button" data-initial-focus disabled={busy} onClick={onClose}>
            취소
          </button>
          <button type="submit" className="danger" disabled={busy}>
            삭제
          </button>
        </>
      }
    >
      <SiteTarget site={site} />
      <p>이 사이트에 저장한 계정과 로그인 정보도 함께 지웁니다. 되돌릴 수 없습니다.</p>
    </ModalDialog>
  )
}
