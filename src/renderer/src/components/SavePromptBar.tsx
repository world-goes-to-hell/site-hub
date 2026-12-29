import type { SavePrompt } from '../../../shared/ipc-shell'
import type { Site } from '../../../shared/types'
import { webAccountSite } from '../../../shared/web-account'
import { Icon } from './icons'
import { siteFullName } from './labels'

const QUESTION: Record<SavePrompt['kind'], string> = {
  new: '계정을 저장할까요?',
  changed: '비밀번호를 바꿀까요?'
}

interface SavePromptBarProps {
  readonly prompt: SavePrompt
  readonly sites: readonly Site[]
  onAnswer(save: boolean): void
}

/** 표시 이름이 아이디와 같으면 아이디만 보여 준다. */
function accountName({ label, username }: SavePrompt): string {
  return label === undefined || label === username ? username : `${label} (${username})`
}

/** 로그인한 계정을 저장할지 묻는 띠. */
export function SavePromptBar({ prompt, sites, onAnswer }: SavePromptBarProps) {
  const site = sites.find(({ id }) => id === prompt.siteId) ?? webAccountSite(prompt.siteId)
  return (
    <section className="account-bar" aria-label="계정 저장">
      <Icon name="key" />
      <p>
        <strong>{QUESTION[prompt.kind]}</strong>
        <span className="ellipsis">
          {[accountName(prompt), site && siteFullName(site)].filter(Boolean).join(' · ')}
        </span>
      </p>
      <button type="button" className="primary" onClick={() => onAnswer(true)}>
        저장
      </button>
      <button type="button" onClick={() => onAnswer(false)}>
        아니요
      </button>
    </section>
  )
}
