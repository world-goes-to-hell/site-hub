import { useEffect, useState } from 'react'
import type { UpdateStatus } from '../../../shared/ipc-shell'
import type { Site } from '../../../shared/types'
import { updateButton } from '../update-model'
import { AgentSetting } from './AgentSetting'
import { AlertSetting } from './AlertSetting'
import { AutoStartSetting } from './AutoStartSetting'
import { siteFullName } from './labels'
import { ModalDialog } from './ModalDialog'
import { ThemeSetting } from './ThemeSetting'
import { SiteListSetting } from './SiteListSetting'

/** main이 보내는 업데이트 상태. 처음 받기 전에는 null이다. */
function useUpdateStatus(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    let live = true
    const unsubscribe = window.hub.onUpdateStatus(setStatus)
    void window.hub.getUpdateStatus().then((first) => {
      if (live) setStatus((current) => current ?? first)
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [])
  return status
}

function AppInfo({ status }: { readonly status: UpdateStatus }) {
  const { label, action } = updateButton(status.phase)
  const run = (): void => {
    if (action === 'check') void window.hub.checkForUpdate()
    if (action === 'download') void window.hub.downloadUpdate()
    if (action === 'install') void window.hub.installUpdate()
  }
  return (
    <section className="setting">
      <h3>앱 정보</h3>
      <div className="setting-row">
        <span>Site.Hub 버전</span>
        <strong>{status.appVersion}</strong>
      </div>
      <div className="setting-row">
        <span role="status">{status.message}</span>
        <button
          type="button"
          className="secondary"
          data-initial-focus
          disabled={action === null}
          onClick={run}
        >
          {label}
        </button>
      </div>
    </section>
  )
}

interface QuickChatProps {
  readonly sites: readonly Site[]
  readonly chatSiteId: string | null
}

function QuickChat({ sites, chatSiteId }: QuickChatProps) {
  const [failure, setFailure] = useState<string | null>(null)
  const choose = (value: string): void => {
    setFailure(null)
    window.hub.setChatSite(value === '' ? null : value).then(
      (result) => !result.ok && setFailure(result.reason),
      () => setFailure('요청을 처리하지 못했습니다. 다시 시도하세요.')
    )
  }
  return (
    <section className="setting">
      <h3>빠른 채팅</h3>
      <p>고른 사이트를 화면 오른쪽 아래 버튼으로 작게 엽니다.</p>
      <select
        aria-label="빠른 채팅 사이트"
        value={chatSiteId ?? ''}
        onChange={(event) => choose(event.target.value)}
      >
        <option value="">사용 안 함</option>
        {sites.map((site) => (
          <option key={site.id} value={site.id}>
            {siteFullName(site)}
          </option>
        ))}
      </select>
      {failure && <p role="alert">{failure}</p>}
    </section>
  )
}

interface SettingsDialogProps extends QuickChatProps {
  /** Chrome 북마크 가져오기 창으로 바꾼다. */
  onImport(): void
  onClose(): void
}

export function SettingsDialog({ sites, chatSiteId, onImport, onClose }: SettingsDialogProps) {
  const status = useUpdateStatus()
  // 상태를 받은 뒤에 열어야 처음 초점이 버튼에 놓인다.
  if (status === null) return null
  return (
    <ModalDialog
      title="설정"
      busy={false}
      error={null}
      footer={
        <button type="button" onClick={onClose}>
          닫기
        </button>
      }
      onClose={onClose}
      onSubmit={onClose}
    >
      <AppInfo status={status} />
      <ThemeSetting />
      <QuickChat sites={sites} chatSiteId={chatSiteId} />
      <AlertSetting />
      <SiteListSetting />
      <AutoStartSetting />
      <AgentSetting />
      <section className="setting">
        <h3>북마크</h3>
        <p>
          Chrome 북마크에서 고른 항목만 사이트로 등록합니다. Chrome에 저장된 비밀번호는 읽지
          않습니다.
        </p>
        <button type="button" className="secondary" onClick={onImport}>
          Chrome 북마크 가져오기
        </button>
      </section>
    </ModalDialog>
  )
}
