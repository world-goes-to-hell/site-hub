import type { Site } from '../../../shared/types'
import { useNotifications } from '../notifications-hook'
import { siteFullName } from './labels'
import { ModalDialog } from './ModalDialog'

const timeText = (time: number): string =>
  new Date(time).toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })

interface Props {
  readonly sites: readonly Site[]
  onOpen(siteId: string): void
  onClose(): void
}

export function NotificationsDialog({ sites, onOpen, onClose }: Props) {
  // 그사이에 지운 사이트는 보이지 않는다.
  const rows = useNotifications().flatMap((entry) => {
    const site = sites.find((each) => each.id === entry.siteId)
    return site ? [{ entry, site }] : []
  })
  return (
    <ModalDialog
      title="알림"
      busy={false}
      error={null}
      footer={
        <>
          <button
            type="button"
            disabled={rows.length === 0}
            onClick={() => void window.hub.clearNotifications()}
          >
            모두 지우기
          </button>
          <button type="button" data-initial-focus onClick={onClose}>
            닫기
          </button>
        </>
      }
      onClose={onClose}
      onSubmit={onClose}
    >
      <p className="notification-help">
        안 읽은 수가 늘어난 사이트와 시각을 모읍니다. 알림 내용은 모으지 않으며, 앱을 끄면 비워집니다.
      </p>
      {rows.length === 0 ? (
        <p className="notification-help">모은 알림이 없습니다.</p>
      ) : (
        <ul className="notifications">
          {rows.map(({ entry, site }) => (
            <li key={entry.id}>
              <button type="button" onClick={() => onOpen(site.id)}>
                <span className="notification-name">{siteFullName(site)}</span>
                <span>안 읽음 {entry.count}</span>
                <time dateTime={new Date(entry.time).toISOString()}>{timeText(entry.time)}</time>
              </button>
            </li>
          ))}
        </ul>
      )}
    </ModalDialog>
  )
}
