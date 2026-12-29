import type { Site } from '../../../shared/types'
import { siteFullName } from './labels'
import { ModalDialog } from './ModalDialog'

interface CounterpartDialogProps {
  /** 열 운영 사이트. */
  readonly site: Site
  /** 열 주소. */
  readonly url: string
  onConfirm(): void
  onClose(): void
}

/** 운영에서 열기 전에 묻는다. 주소를 여는 것만으로 처리되는 요청이 있는 화면이 있다. */
export function CounterpartDialog({ site, url, onConfirm, onClose }: CounterpartDialogProps) {
  return (
    <ModalDialog
      title={`${siteFullName(site)} 운영에서 열까요?`}
      className="dialog-confirm"
      busy={false}
      error={null}
      onClose={onClose}
      onSubmit={onConfirm}
      footer={
        <>
          <button type="button" data-initial-focus onClick={onClose}>
            취소
          </button>
          <button type="submit" className="danger">
            운영에서 열기
          </button>
        </>
      }
    >
      <p className="dialog-url">{url}</p>
      <p>운영 환경입니다. 주소를 여는 것만으로 데이터가 바뀌는 화면이 아닌지 확인하세요.</p>
    </ModalDialog>
  )
}
