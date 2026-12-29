import { useEffect, useRef } from 'react'
import type { AccountSummary } from '../../../shared/types'
import { Icon } from './icons'

export type CopyField = 'username' | 'password'

export interface Copied {
  readonly accountId: string
  readonly field: CopyField
}

export interface AccountRowActions {
  fill(account: AccountSummary): void
  /** 로그인 공간을 따로 쓰는 탭에서 연다. 등록하지 않은 주소의 계정에는 없다. */
  readonly openTab?: (account: AccountSummary) => void
  copy(account: AccountSummary, field: CopyField): void
  edit(account: AccountSummary): void
  remove(account: AccountSummary): void
}

const COPY_LABEL: Record<CopyField, string> = { username: '아이디', password: '비밀번호' }
const COPY_NOTE: Record<CopyField, string> = {
  username: '아이디를 복사했습니다.',
  password: '비밀번호를 복사했습니다. 30초 뒤 클립보드에서 지웁니다.'
}
const OPEN_HINT = '지금 로그인을 둔 채, 이 계정으로 로그인하는 탭을 새로 엽니다.'
const FILL_HINT = '지금 화면의 로그인 칸에 채웁니다. 로그인 버튼은 누르지 않습니다.'

interface AccountRowProps {
  readonly account: AccountSummary
  readonly copied: CopyField | null
  readonly busy: boolean
  readonly actions: AccountRowActions
}

function AccountRow({ account, copied, busy, actions }: AccountRowProps) {
  const copyButton = (field: CopyField) => (
    <button
      type="button"
      className={copied === field ? 'done' : undefined}
      disabled={busy}
      onClick={() => actions.copy(account, field)}
    >
      {copied === field ? `✓ ${COPY_LABEL[field]} 복사함` : `${COPY_LABEL[field]} 복사`}
    </button>
  )
  return (
    <li className="account">
      <div className="account-head">
        <div className="account-who">
          <strong title={account.label}>{account.label}</strong>
          <span title={account.username}>{account.username}</span>
        </div>
        <button
          type="button"
          className="account-fill"
          title={FILL_HINT}
          disabled={busy}
          onClick={() => actions.fill(account)}
        >
          입력
        </button>
      </div>
      <div className="account-actions">
        {copyButton('username')}
        {copyButton('password')}
        {actions.openTab && (
          <button type="button" title={OPEN_HINT} disabled={busy} onClick={() => actions.openTab?.(account)}>
            새 탭에서 열기
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => actions.edit(account)}>
          수정
        </button>
        <button
          type="button"
          className="remove"
          disabled={busy}
          onClick={() => actions.remove(account)}
        >
          삭제
        </button>
      </div>
    </li>
  )
}

interface AccountListProps {
  readonly accounts: readonly AccountSummary[]
  readonly copied: Copied | null
  readonly busy: boolean
  readonly actions: AccountRowActions
  onAdd(): void
}

export function AccountList({ accounts, copied, busy, actions, onAdd }: AccountListProps) {
  const add = useRef<HTMLButtonElement>(null)
  // 추가나 수정에서 돌아오면 초점을 둔 요소가 없어진다.
  useEffect(() => add.current?.focus(), [])
  return (
    <>
      <ul className="accounts">
        {accounts.map((account) => (
          <AccountRow
            key={account.id}
            account={account}
            copied={copied?.accountId === account.id ? copied.field : null}
            busy={busy}
            actions={actions}
          />
        ))}
      </ul>
      {copied && (
        <p className="account-note" role="status">
          {COPY_NOTE[copied.field]}
        </p>
      )}
      <button ref={add} type="button" className="account-add" onClick={onAdd}>
        <Icon name="plus" />
        계정 추가
      </button>
    </>
  )
}
