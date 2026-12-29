import { useEffect, useState } from 'react'
import type { AccountSummary, Result, Site } from '../../../shared/types'
import { webOriginOf } from '../../../shared/web-account'
import { useAccounts, useRequest } from '../account-requests'
import { AccountFields, EMPTY_DRAFT, type AccountDraft } from './AccountFields'
import { AccountList, type AccountRowActions, type Copied, type CopyField } from './AccountList'
import { DeleteAccountDialog } from './DeleteAccountDialog'
import { SiteTarget } from './labels'
import { ModalDialog } from './ModalDialog'

/** 복사 표시를 거두는 때. main이 클립보드를 지우는 때와 같다. */
const COPIED_MS = 30_000

const COPY: Record<CopyField, (accountId: string) => Promise<Result<null>>> = {
  username: (accountId) => window.hub.copyUsername(accountId),
  password: (accountId) => window.hub.copyPassword(accountId)
}

function useCopied() {
  const [copied, setCopied] = useState<Copied | null>(null)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(null), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied])
  return [copied, setCopied] as const
}

/** 계정 창의 상태와 동작. */
function useAccountDialog(siteId: string, onClose: () => void) {
  const { busy, error, send } = useRequest()
  const { accounts, reload } = useAccounts(siteId, send)
  const [draft, setDraft] = useState<AccountDraft | null>(null)
  const [deleting, setDeleting] = useState<AccountSummary | null>(null)
  const [copied, setCopied] = useCopied()

  const openTab = async ({ id }: AccountSummary): Promise<void> => {
    const opened = await send(
      () => window.hub.openAccountTab(siteId, id),
      '탭을 열지 못했습니다. 다시 시도하세요.'
    )
    if (opened) onClose()
  }
  const actions: AccountRowActions = {
    openTab: webOriginOf(siteId) === null ? (account) => void openTab(account) : undefined,
    async fill({ id }) {
      const filled = await send(
        () => window.hub.fillAccount(id),
        '계정을 입력하지 못했습니다. 다시 시도하세요.'
      )
      if (filled) onClose()
    },
    async copy({ id }, field) {
      setCopied(null)
      const done = await send(() => COPY[field](id), '복사하지 못했습니다. 다시 시도하세요.')
      if (done) setCopied({ accountId: id, field })
    },
    edit({ id, label, username }) {
      setCopied(null)
      setDraft({ id, label, username, password: '' })
    },
    remove: setDeleting
  }
  const save = async (input: AccountDraft): Promise<void> => {
    const saved = await send(
      () => window.hub.saveAccount({ ...input, siteId }),
      '계정을 저장하지 못했습니다. 다시 시도하세요.'
    )
    if (!saved) return
    await reload()
    setDraft(null)
  }
  const add = (): void => {
    setCopied(null)
    setDraft(EMPTY_DRAFT)
  }
  const deleted = (): void => {
    setDeleting(null)
    setCopied(null)
    void reload()
  }
  const view = { accounts, draft, deleting, copied, busy, error }
  return { ...view, actions, save, add, setDraft, setDeleting, deleted }
}

interface FooterProps {
  readonly form: boolean
  readonly busy: boolean
  onCancel(): void
}

function Footer({ form, busy, onCancel }: FooterProps) {
  return (
    <>
      <button type="button" disabled={busy} onClick={onCancel}>
        {form ? '취소' : '닫기'}
      </button>
      {form && (
        <button type="submit" className="primary" disabled={busy}>
          저장
        </button>
      )}
    </>
  )
}

function titleOf(draft: AccountDraft | null, isEmpty: boolean): string {
  if (draft?.id !== undefined) return '계정 수정'
  return draft && !isEmpty ? '계정 추가' : '계정 관리'
}

interface AccountDialogProps {
  readonly site: Site
  onClose(): void
}

export function AccountDialog({ site, onClose }: AccountDialogProps) {
  const dialog = useAccountDialog(site.id, onClose)
  const { accounts, draft, deleting, busy } = dialog
  const isEmpty = accounts?.length === 0
  // 계정이 없으면 추가 양식을 바로 보여 준다.
  const form = draft ?? (isEmpty ? EMPTY_DRAFT : null)
  const cancel = (): void => (form && !isEmpty ? dialog.setDraft(null) : onClose())
  return (
    <>
      <ModalDialog
        title={titleOf(draft, isEmpty)}
        className="dialog-accounts"
        busy={busy}
        error={dialog.error}
        footer={<Footer form={form !== null} busy={busy} onCancel={cancel} />}
        onClose={onClose}
        onSubmit={() => form && void dialog.save(form)}
      >
        <SiteTarget site={site} />
        {isEmpty && (
          <p className="account-empty">
            <strong>저장한 계정이 없습니다.</strong>
            <span>로그인하면 저장할지 묻습니다. 아래에서 직접 추가할 수도 있습니다.</span>
          </p>
        )}
        {form && <AccountFields draft={form} onChange={dialog.setDraft} />}
        {!form && accounts && (
          <AccountList
            accounts={accounts}
            copied={dialog.copied}
            busy={busy}
            actions={dialog.actions}
            onAdd={dialog.add}
          />
        )}
      </ModalDialog>
      {deleting && (
        <DeleteAccountDialog
          site={site}
          account={deleting}
          onDeleted={dialog.deleted}
          onClose={() => dialog.setDeleting(null)}
        />
      )}
    </>
  )
}
