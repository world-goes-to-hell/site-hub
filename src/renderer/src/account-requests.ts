import { useCallback, useEffect, useState } from 'react'
import type { AccountSummary, Result } from '../../shared/types'

/** 한 창에서 보내는 요청. 실패한 이유는 창 안에 보여 준다. */
export function useRequest() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 실패하면 null이다. */
  const send = useCallback(async <T>(request: () => Promise<Result<T>>, failure: string) => {
    setBusy(true)
    setError(null)
    try {
      const result = await request()
      if (result.ok) return { value: result.value }
      setError(result.reason)
    } catch {
      setError(failure)
    } finally {
      setBusy(false)
    }
    return null
  }, [])
  return { busy, error, send }
}

type Send = ReturnType<typeof useRequest>['send']

/** 그 사이트의 계정 목록. 처음 받기 전에는 null이다. */
export function useAccounts(siteId: string, send: Send) {
  const [accounts, setAccounts] = useState<readonly AccountSummary[] | null>(null)
  const reload = useCallback(async (): Promise<void> => {
    const listed = await send(
      () => window.hub.listAccounts(siteId),
      '저장한 계정을 읽지 못했습니다. 창을 닫고 다시 여세요.'
    )
    if (listed) setAccounts(listed.value)
  }, [siteId, send])
  useEffect(() => {
    void reload()
  }, [reload])
  return { accounts, reload }
}
