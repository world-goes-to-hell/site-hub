import { Icon } from './icons'

interface NoticeBarProps {
  readonly notice: string
  onDismiss(): void
}

export function NoticeBar({ notice, onDismiss }: NoticeBarProps) {
  return (
    <div className="notice" role="status">
      <div>
        {notice.split('\n').map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </div>
      <button type="button" className="icon-button" aria-label="알림 닫기" onClick={onDismiss}>
        <Icon name="close" />
      </button>
    </div>
  )
}
