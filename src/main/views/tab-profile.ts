import { randomUUID } from 'node:crypto'

/**
 * '다른 계정으로 새 탭'의 로그인 공간. 이름에 persist:가 없어 메모리에만 있고 앱을 끄면 로그아웃된다.
 * 탭의 id로 쓰는 공간 이름(uuid)에는 'l'이 없으므로 겹치지 않는다.
 */
const PREFIX = 'alt-'
const FRESH_LABEL = '새 로그인'

export interface AccountProfile {
  /** null이면 '새로 로그인'이다. 자동으로 채우지 않는다. */
  readonly accountId: string | null
  readonly label: string
}

export interface PickedAccount {
  readonly id: string
  readonly label: string
}

export interface AccountSpaces {
  /** 계정마다 하나를 쓰고, 새로 로그인은 열 때마다 새로 만든다. 공간 이름을 돌려준다. */
  open(siteId: string, account: PickedAccount | null): string
  /** 계정 공간이 아니면 null이다. */
  profileOf(spaceId: string): AccountProfile | null
  /** 사이트의 공간 이름들을 돌려주고 잊는다. */
  takeSite(siteId: string): readonly string[]
  /** 계정의 공간 이름들을 돌려주고 잊는다. */
  takeAccount(accountId: string): readonly string[]
}

export const isAccountSpace = (spaceId: string): boolean => spaceId.startsWith(PREFIX)

export function createAccountSpaces(newId: () => string = randomUUID): AccountSpaces {
  type Space = AccountProfile & { readonly siteId: string }
  let spaces: ReadonlyMap<string, Space> = new Map()
  const take = (matches: (space: Space) => boolean): readonly string[] => {
    const taken = [...spaces].filter(([, space]) => matches(space)).map(([id]) => id)
    spaces = new Map([...spaces].filter(([, space]) => !matches(space)))
    return taken
  }
  return {
    open(siteId, account) {
      const spaceId = `${PREFIX}${siteId}-${account?.id ?? newId()}`
      const profile = account
        ? { siteId, accountId: account.id, label: account.label }
        : { siteId, accountId: null, label: FRESH_LABEL }
      spaces = new Map([...spaces, [spaceId, profile]])
      return spaceId
    },
    profileOf(spaceId) {
      const found = spaces.get(spaceId)
      return found ? { accountId: found.accountId, label: found.label } : null
    },
    takeSite: (siteId) => take((space) => space.siteId === siteId),
    takeAccount: (accountId) => take((space) => space.accountId === accountId)
  }
}
