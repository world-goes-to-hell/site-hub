import { useState } from 'react'
import type { DownloadEntry } from '../../../shared/ipc-shell'
import type { Result } from '../../../shared/types'
import { useDownloads } from '../downloads-hook'
import { FileIcon } from './FileIcon'
import { Icon } from './icons'
import { ModalDialog } from './ModalDialog'

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function statusText({ status, received, total }: DownloadEntry): string {
  if (status === 'done') return size(received)
  if (status === 'cancelled') return '취소함'
  if (status === 'failed') return '받지 못함'
  if (total === 0) return `${size(received)} 받는 중`
  return `${size(received)} / ${size(total)} (${Math.floor((received * 100) / total)}%)`
}

interface RowProps {
  readonly entry: DownloadEntry
  report(task: Promise<Result<null> | void>): void
}

function Row({ entry, report }: RowProps) {
  const { id, name, status, received, total, canOpen } = entry
  return (
    <li className="download">
      <FileIcon entry={entry} />
      <div className="download-text">
        <span className="download-name" title={name}>
          {name}
        </span>
        <span className="download-status">{statusText(entry)}</span>
        {status === 'progressing' && (
          <progress aria-label={`${name} 진행률`} max={total || undefined} value={received} />
        )}
      </div>
      {status === 'progressing' && (
        <button type="button" className="secondary" onClick={() => report(window.hub.cancelDownload(id))}>
          취소
        </button>
      )}
      {canOpen && (
        <button type="button" className="secondary" onClick={() => report(window.hub.openDownload(id))}>
          열기
        </button>
      )}
      {status === 'done' && (
        <button
          type="button"
          className="icon-button"
          title="폴더에서 보기"
          aria-label="폴더에서 보기"
          onClick={() => report(window.hub.showDownload(id))}
        >
          <Icon name="folder" />
        </button>
      )}
    </li>
  )
}

export function DownloadsDialog({ onClose }: { onClose(): void }) {
  const list = useDownloads()
  const [failure, setFailure] = useState<string | null>(null)
  const report = (task: Promise<Result<null> | void>): void => {
    setFailure(null)
    task.then(
      (result) => result && !result.ok && setFailure(result.reason),
      () => setFailure('요청을 처리하지 못했습니다. 다시 시도하세요.')
    )
  }
  return (
    <ModalDialog
      title="내려받기"
      busy={false}
      error={failure}
      footer={
        <>
          <button
            type="button"
            disabled={list.every((entry) => entry.status === 'progressing')}
            onClick={() => report(window.hub.clearDownloads())}
          >
            끝난 항목 지우기
          </button>
          <button type="button" data-initial-focus onClick={onClose}>
            닫기
          </button>
        </>
      }
      onClose={onClose}
      onSubmit={onClose}
    >
      {list.length === 0 ? (
        <p className="download-empty">받은 파일이 없습니다. 앱을 끄면 목록은 비워집니다.</p>
      ) : (
        <ul className="downloads">
          {list.map((entry) => (
            <Row key={entry.id} entry={entry} report={report} />
          ))}
        </ul>
      )}
    </ModalDialog>
  )
}
