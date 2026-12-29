import {
  ACCOUNT_LIMITS,
  type AccountInput,
  type AccountSummary,
  type Result,
  type Site
} from '../shared/types'
import { webAccountId, webOriginOf } from '../shared/web-account'
import type { AccountStore } from './store/account-store'
import { fail, isFilled, isRecord } from './store/list-file'

export interface AccountServiceDeps {
  sites(): readonly Site[]
  readonly accounts: Pick<AccountStore, 'list' | 'find' | 'save' | 'reveal' | 'remove'>
  /** 사이트를 지우는 작업과 겹치면 지운 사이트의 비밀번호가 남는다. */
  inOrder<T>(task: () => Promise<T>): Promise<T>
  readonly clipboard: {
    writeText(text: string): Promise<void>
    copySecret(text: string): Promise<void>
  }
  /** 아이디나 비밀번호가 바뀌거나 계정이 생기고 없어졌다. usernames는 전과 후의 아이디다. */
  onAccountsEdited(siteId: string, usernames: readonly string[]): void
  /** 계정을 지웠거나 아이디를 바꿨다. 그 계정으로 연 탭의 로그인은 버려야 한다. */
  onAccountGone(accountId: string): void
}

/** 계정 관리 화면의 요청. 받은 값은 모두 여기에서 확인하고, 비밀번호는 돌려주지 않는다. */
export interface AccountService {
  list(siteId: string): Result<readonly AccountSummary[]>
  save(input: unknown): Promise<Result<AccountSummary>>
  remove(accountId: string): Promise<Result<null>>
  copyUsername(accountId: string): Promise<Result<null>>
  copyPassword(accountId: string): Promise<Result<null>>
}

const DONE: Result<null> = { ok: true, value: null }
const INVALID = '계정 정보가 올바르지 않습니다.'
const NO_SITE = '사이트를 찾을 수 없습니다.'
const NO_ACCOUNT = '계정을 찾을 수 없습니다.'
const DUPLICATE = '이 사이트에 같은 아이디의 계정이 이미 있습니다.'
const NOT_COPIED = '클립보드에 복사하지 못했습니다. 다시 시도하세요.'
const FIELD_NAME = { label: '표시 이름', username: '아이디', password: '비밀번호' } as const

/** 이유에 입력값을 넣지 않는다. */
function parseRequest(raw: unknown): Result<AccountInput> {
  if (!isRecord(raw)) return fail(INVALID)
  const { id, siteId, label, username, password } = raw
  if ((id !== undefined && !isFilled(id)) || !isFilled(siteId)) return fail(INVALID)
  if (typeof label !== 'string' || typeof username !== 'string') return fail(INVALID)
  if (typeof password !== 'string') return fail(INVALID)
  const value = { id: id as string | undefined, siteId, label, username, password }
  const long = (['label', 'username', 'password'] as const).find(
    (field) => value[field].length > ACCOUNT_LIMITS[field]
  )
  if (long) return fail(`${FIELD_NAME[long]}: ${ACCOUNT_LIMITS[long]}자까지 입력할 수 있습니다.`)
  return { ok: true, value }
}

async function copy(write: () => Promise<void>): Promise<Result<null>> {
  try {
    await write()
    return DONE
  } catch {
    // 오류에는 복사하려던 값이 들어 있을 수 있어 내보내지 않는다.
    return fail(NOT_COPIED)
  }
}

class CheckedAccountService implements AccountService {
  constructor(private readonly deps: AccountServiceDeps) {}

  list(siteId: string): Result<readonly AccountSummary[]> {
    if (!this.hasSite(siteId)) return fail(NO_SITE)
    return { ok: true, value: this.deps.accounts.list(siteId) }
  }

  save(raw: unknown): Promise<Result<AccountSummary>> {
    const parsed = parseRequest(raw)
    if (!parsed.ok) return Promise.resolve(parsed)
    return this.deps.inOrder(() => this.apply(parsed.value))
  }

  remove(accountId: string): Promise<Result<null>> {
    return this.deps.inOrder(async () => {
      const account = this.find(accountId)
      if (!account) return fail(NO_ACCOUNT)
      try {
        await this.deps.accounts.remove(accountId)
      } catch {
        return fail('계정을 지우지 못했습니다. 다시 시도하세요.')
      }
      this.deps.onAccountsEdited(account.siteId, [account.username])
      this.deps.onAccountGone(accountId)
      return DONE
    })
  }

  async copyUsername(accountId: string): Promise<Result<null>> {
    const account = this.find(accountId)
    if (!account) return fail(NO_ACCOUNT)
    return copy(() => this.deps.clipboard.writeText(account.username))
  }

  async copyPassword(accountId: string): Promise<Result<null>> {
    if (!this.find(accountId)) return fail(NO_ACCOUNT)
    const revealed = await this.deps.accounts.reveal(accountId)
    if (!revealed.ok) return revealed
    return copy(() => this.deps.clipboard.copySecret(revealed.value.password))
  }

  /** 등록한 사이트이거나, 등록하지 않은 주소의 origin이다. */
  private hasSite(siteId: string): boolean {
    const sites = this.deps.sites()
    const origin = webOriginOf(siteId)
    if (origin !== null) return webAccountId(origin, sites) === siteId
    return sites.some((site) => site.id === siteId)
  }

  private find(accountId: string): AccountSummary | undefined {
    const account = this.deps.accounts.find(accountId)
    return account && this.hasSite(account.siteId) ? account : undefined
  }

  private async apply(input: AccountInput): Promise<Result<AccountSummary>> {
    const { id, siteId } = input
    if (!this.hasSite(siteId)) return fail(NO_SITE)
    const before = id === undefined ? undefined : this.find(id)
    if (id !== undefined && before?.siteId !== siteId) return fail(NO_ACCOUNT)
    const username = input.username.trim()
    const taken =
      before?.username !== username &&
      this.deps.accounts.list(siteId).some((other) => other.username === username)
    if (taken) return fail(DUPLICATE)
    const saved = await this.deps.accounts.save(input)
    if (saved.ok && before && before.username !== username) this.deps.onAccountGone(before.id)
    const relabelled = before?.username === username && !input.password
    if (saved.ok && !relabelled) {
      const names = [before?.username ?? saved.value.username, saved.value.username]
      this.deps.onAccountsEdited(siteId, [...new Set(names)])
    }
    return saved
  }
}

export function createAccountService(deps: AccountServiceDeps): AccountService {
  return new CheckedAccountService(deps)
}
