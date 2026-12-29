import { useEffect, useId, useRef } from 'react'
import { ACCOUNT_LIMITS } from '../../../shared/types'

/** 추가하거나 수정하는 중인 값. id가 있으면 수정이다. */
export interface AccountDraft {
  readonly id?: string
  readonly label: string
  readonly username: string
  /** 새로 친 비밀번호만 담는다. 저장한 비밀번호는 화면에 오지 않는다. */
  readonly password: string
}

export const EMPTY_DRAFT: AccountDraft = { label: '', username: '', password: '' }

interface AccountFieldsProps {
  readonly draft: AccountDraft
  onChange(draft: AccountDraft): void
}

export function AccountFields({ draft, onChange }: AccountFieldsProps) {
  const id = useId()
  const first = useRef<HTMLInputElement>(null)
  // 대화상자가 열린 뒤에 옮겨야 닫기 버튼이 초점을 가져가지 않는다.
  useEffect(() => first.current?.focus(), [])
  const editing = draft.id !== undefined
  const field = (name: 'label' | 'username' | 'password') => ({
    id: `${id}-${name}`,
    value: draft[name],
    onChange: (event: { currentTarget: HTMLInputElement }) =>
      onChange({ ...draft, [name]: event.currentTarget.value })
  })
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-label`}>표시 이름</label>
        <input
          {...field('label')}
          ref={first}
          maxLength={ACCOUNT_LIMITS.label}
          placeholder={editing ? undefined : '예: 관리자'}
          autoComplete="off"
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-username`}>아이디</label>
        <input
          {...field('username')}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={editing ? `${id}-username-hint` : undefined}
        />
        {editing && (
          <p id={`${id}-username-hint`} className="field-hint">
            아이디를 바꾸면 이 계정으로 연 탭은 닫힙니다.
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor={`${id}-password`}>비밀번호</label>
        <input
          {...field('password')}
          type="password"
          placeholder={editing ? '바꿀 때만 입력' : undefined}
          autoComplete="new-password"
          aria-describedby={`${id}-hint`}
        />
        <p id={`${id}-hint`} className="field-hint">
          {editing
            ? '비워 두면 저장한 비밀번호를 그대로 씁니다. 저장한 비밀번호는 다시 보여 주지 않습니다.'
            : '비밀번호는 이 PC에 암호화해 저장합니다.'}
        </p>
      </div>
    </>
  )
}
