import { useState } from 'react'
import { parseWebUrl } from '../../../shared/url-match'
import { ModalDialog } from './ModalDialog'

interface OriginChangeDialogProps {
  readonly before: string
  readonly after: string
  readonly busy: boolean
  onCancel(): void
  onConfirm(keepAccounts: boolean): void
}

const CHOICES = [
  {
    keep: false,
    label: '계정 지우기 (권장)',
    detail: '저장한 계정과 로그인 정보를 지웁니다. 새 주소에서 다시 로그인하세요.'
  },
  {
    keep: true,
    label: '계정 그대로 두기',
    detail: '같은 시스템의 주소만 바뀐 경우에 고르세요. 저장한 비밀번호를 새 주소에서 사용합니다.'
  }
]

const originOf = (url: string): string => parseWebUrl(url)?.origin ?? url

/** 저장한 비밀번호가 다른 서버로 가지 않도록, 고르지 않으면 지운다. */
export function OriginChangeDialog(props: OriginChangeDialogProps) {
  const { before, after, busy, onCancel, onConfirm } = props
  const [keep, setKeep] = useState(false)
  return (
    <ModalDialog
      title="저장한 계정을 지울까요?"
      className="dialog-confirm"
      busy={busy}
      error={null}
      onClose={onCancel}
      onSubmit={() => onConfirm(keep)}
      footer={
        <>
          <button type="button" disabled={busy} onClick={onCancel}>
            취소
          </button>
          <button type="submit" className="primary" disabled={busy}>
            저장
          </button>
        </>
      }
    >
      <p>사이트의 서버 주소가 바뀝니다. 이 사이트에는 저장한 계정이 있습니다.</p>
      <p className="origin-change">
        {originOf(before)} → <strong>{originOf(after)}</strong>
      </p>
      {CHOICES.map(({ keep: value, label, detail }) => (
        <label key={label} className="choice">
          <input
            type="radio"
            name="accounts"
            data-initial-focus={value ? undefined : true}
            checked={keep === value}
            onChange={() => setKeep(value)}
          />
          <span>
            <strong>{label}</strong>
            <small>{detail}</small>
          </span>
        </label>
      ))}
    </ModalDialog>
  )
}
