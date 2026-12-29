import type { AccountSummary, Result, Site } from '../../../shared/types'
import { useRequest } from '../account-requests'
import { SiteTarget } from './labels'
import { ModalDialog } from './ModalDialog'

interface DeleteAccountDialogProps {
  readonly site: Site
  readonly account: AccountSummary
  onDeleted(): void
  onClose(): void
}

export function DeleteAccountDialog(props: DeleteAccountDialogProps) {
  const { site, account, onDeleted, onClose } = props
  const { busy, error, send } = useRequest()
  const remove = async (): Promise<void> => {
    const removed = await send(
      (): Promise<Result<null>> => window.hub.deleteAccount(account.id),
      '계정을 삭제하지 못했습니다. 다시 시도하세요.'
    )
    if (removed) onDeleted()
  }
  return (
    <ModalDialog
      title={`${account.label} 계정을 삭제할까요?`}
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
      <p>
        아이디 <strong>{account.username}</strong>의 저장한 비밀번호를 지웁니다. 되돌릴 수
        없습니다. 이 계정으로 연 탭이 있으면 닫힙니다.
      </p>
    </ModalDialog>
  )
}
