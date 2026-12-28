import { useEffect, useState } from 'react'
import type { DownloadEntry } from '../../shared/ipc-shell'

/** main이 가진 내려받기 목록. 처음 받기 전에는 비어 있다. */
export function useDownloads(): readonly DownloadEntry[] {
  const [list, setList] = useState<readonly DownloadEntry[]>([])
  useEffect(() => {
    let live = true
    let pushed = false
    const unsubscribe = window.hub.onDownloads((next) => {
      pushed = true
      setList(next)
    })
    void window.hub.getDownloads().then((first) => {
      if (live && !pushed) setList(first)
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [])
  return list
}
