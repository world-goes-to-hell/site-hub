import { useEffect, useState } from 'react'
import type { NotificationEntry } from '../../shared/ipc-shell'

/** main이 모은 알림. 처음 받기 전에는 비어 있다. */
export function useNotifications(): readonly NotificationEntry[] {
  const [list, setList] = useState<readonly NotificationEntry[]>([])
  useEffect(() => {
    let live = true
    let pushed = false
    const unsubscribe = window.hub.onNotifications((next) => {
      pushed = true
      setList(next)
    })
    void window.hub.getNotifications().then((first) => {
      if (live && !pushed) setList(first)
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [])
  return list
}
