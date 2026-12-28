import { createContext, useContext } from 'react'

/** 사이트 id마다의 안 읽은 수. */
export const UnreadContext = createContext<Readonly<Record<string, number>>>({})

export function useUnread(siteId: string | null): number {
  return useContext(UnreadContext)[siteId ?? ''] ?? 0
}

export function UnreadBadge({ siteId }: { readonly siteId: string | null }) {
  const count = useUnread(siteId)
  if (count === 0) return null
  return (
    // 수가 바뀌면 새로 그려, 나타나는 움직임으로 알린다.
    <span key={count} className="unread" role="img" aria-label={`안 읽음 ${count}개`}>
      {count > 99 ? '99+' : count}
    </span>
  )
}
