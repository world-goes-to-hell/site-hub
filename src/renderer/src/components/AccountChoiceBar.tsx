import type { AccountChoice } from '../../../shared/ipc-shell'
import { Icon } from './icons'

interface AccountChoiceBarProps {
  readonly choice: AccountChoice
  onChoose(accountId: string): void
  onClose(): void
}

/** 저장한 계정이 여러 개인 로그인 화면에서 입력할 계정을 고르는 띠. */
export function AccountChoiceBar({ choice, onChoose, onClose }: AccountChoiceBarProps) {
  return (
    <section className="account-bar" aria-label="계정 고르기">
      <Icon name="key" />
      <strong>입력할 계정을 고르세요.</strong>
      <div className="account-choices">
        {choice.accounts.map(({ id, label, username }) => (
          <button key={id} type="button" title={username} onClick={() => onChoose(id)}>
            <span className="ellipsis">{label}</span>
          </button>
        ))}
      </div>
      <button type="button" className="icon-button" aria-label="계정 고르기 닫기" onClick={onClose}>
        <Icon name="close" />
      </button>
    </section>
  )
}
