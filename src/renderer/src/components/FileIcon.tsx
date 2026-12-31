import { useEffect, useState } from 'react'
import type { DownloadEntry } from '../../../shared/ipc-shell'
import { fileKind } from '../file-kind'

/** 다 받은 사진의 미리보기. 만들지 못하면 null이다. */
function useThumbnail(id: string, wanted: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!wanted) return
    let live = true
    window.hub.getDownloadThumbnail(id).then(
      (next) => live && setUrl(next),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [id, wanted])
  return url
}

/** 사진은 미리보기로, 그 밖의 파일은 확장자를 적은 종이 모양으로 보여 준다. 이름이 옆에 있으므로 읽지 않는다. */
export function FileIcon({ entry }: { readonly entry: DownloadEntry }) {
  const { kind, label } = fileKind(entry.name)
  const thumbnail = useThumbnail(entry.id, kind === 'image' && entry.status === 'done')
  if (thumbnail) return <img className="file-thumb" src={thumbnail} alt="" />
  return (
    <span className={`file-icon file-${kind}`} aria-hidden="true">
      <svg viewBox="0 0 40 40">
        <path className="file-page" d="M9 2.5h15L33.5 12v22.5a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3v-29a3 3 0 0 1 3-3Z" />
        <path className="file-fold" d="M24 2.5V9a3 3 0 0 0 3 3h6.5" />
      </svg>
      <span data-long={label.length > 3 || undefined}>{label}</span>
    </span>
  )
}
