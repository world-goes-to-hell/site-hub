import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AccountInput, AccountSummary, Result } from '../../shared/types'
import type { Cipher } from './crypto'
import { fail, isFilled, isRecord, openListFile, type Change, type ListFile } from './list-file'

export type { AccountInput }

export interface AccountStore {
  readonly recoveredFrom: string | null
  list(siteId: string): AccountSummary[]
  /** 계정이 하나라도 있는 사이트의 id. */
  siteIds(): readonly string[]
  find(id: string): AccountSummary | undefined
  save(input: AccountInput): Promise<Result<AccountSummary>>
  reveal(id: string): Promise<Result<{ username: string; password: string }>>
  remove(id: string): Promise<void>
  removeBySite(siteId: string): Promise<void>
  /** from의 계정을 모두 to로 옮긴다. */
  moveSite(from: string, to: string): Promise<void>
  compare(siteId: string, username: string, password: string): Promise<'new' | 'changed' | 'same'>
}

interface Account extends AccountSummary {
  readonly secret: string
}

type Accounts = ListFile<Account>
type Saved = Result<AccountSummary>

const UNAVAILABLE = 'Windows 암호화를 사용할 수 없어 저장하지 않았습니다.'
const NOT_ENCRYPTED = '비밀번호를 암호화하지 못해 저장하지 않았습니다.'
const NOT_SAVED = '계정 파일을 저장하지 못했습니다.'
const UNREADABLE = '저장한 비밀번호를 읽지 못했습니다. 계정을 수정해 비밀번호를 다시 입력하세요.'

function parseAccount(raw: unknown): Account | null {
  if (!isRecord(raw)) return null
  const { id, siteId, label, username, secret } = raw
  if (!isFilled(id) || !isFilled(siteId) || !isFilled(username) || !isFilled(secret)) return null
  return typeof label === 'string' ? { id, siteId, label, username, secret } : null
}

function summarize({ id, siteId, label, username }: Account): AccountSummary {
  return { id, siteId, label, username }
}

/** 이유에 입력값을 넣지 않는다. */
function parseInput(raw: unknown): Result<AccountInput> {
  if (!isRecord(raw)) return fail('계정 정보가 올바르지 않습니다.')
  const { id, siteId, label, username, password } = raw
  if (id !== undefined && !isFilled(id)) return fail('계정 정보가 올바르지 않습니다.')
  if (!isFilled(siteId)) return fail('계정을 저장할 사이트가 없습니다.')
  if (!isFilled(username)) return fail('아이디를 입력하세요.')
  if (typeof label !== 'string') return fail('계정 정보가 올바르지 않습니다.')
  if (typeof password !== 'string' || (id === undefined && !password)) {
    return fail('비밀번호를 입력하세요.')
  }
  const name = username.trim()
  const value = { id, siteId, label: label.trim() || name, username: name, password }
  return { ok: true, value }
}

/** 암호화를 쓸 수 없거나 실패하면 이유를 돌려준다. 오류 내용은 밖으로 내보내지 않는다. */
async function seal(cipher: Cipher, plain: string): Promise<Result<string>> {
  try {
    if (!(await cipher.isAvailable())) return fail(UNAVAILABLE)
  } catch {
    return fail(UNAVAILABLE)
  }
  try {
    return { ok: true, value: await cipher.encrypt(plain) }
  } catch {
    return fail(NOT_ENCRYPTED)
  }
}

async function applySave(
  accounts: readonly Account[],
  input: AccountInput,
  cipher: Cipher
): Promise<Change<Account, Saved>> {
  const before = accounts.find((account) => account.id === input.id)
  if (input.id !== undefined && !before) return { result: fail('수정할 계정을 찾을 수 없습니다.') }
  if (before && before.siteId !== input.siteId) {
    return { result: fail('계정을 다른 사이트로 옮길 수 없습니다.') }
  }
  const sealed: Result<string> =
    before && !input.password
      ? { ok: true, value: before.secret }
      : await seal(cipher, input.password)
  if (!sealed.ok) return { result: sealed }
  const account: Account = {
    id: before?.id ?? randomUUID(),
    siteId: input.siteId,
    label: input.label,
    username: input.username,
    secret: sealed.value
  }
  const items = before
    ? accounts.map((other) => (other === before ? account : other))
    : [...accounts, account]
  return { items, result: { ok: true, value: summarize(account) } }
}

/** 그 사이에 바뀐 비밀번호는 덮어쓰지 않는다. 실패하면 다음에 읽을 때 다시 시도한다. */
async function reseal(file: Accounts, cipher: Cipher, old: Account, plain: string): Promise<void> {
  const isOld = (account: Account): boolean =>
    account.id === old.id && account.secret === old.secret
  try {
    await file.change(async (accounts) => {
      if (!accounts.some(isOld)) return { result: undefined }
      const sealed = await seal(cipher, plain)
      if (!sealed.ok) return { result: undefined }
      const items = accounts.map((a) => (isOld(a) ? { ...a, secret: sealed.value } : a))
      return { items, result: undefined }
    })
  } catch {
    // 기존 암호문으로도 읽을 수 있으므로 읽기를 실패시키지 않는다.
  }
}

/** 읽지 못하면 null이다. 항목은 지우지 않는다. */
async function unseal(file: Accounts, cipher: Cipher, account: Account): Promise<string | null> {
  try {
    const { plain, stale } = await cipher.decrypt(account.secret)
    if (stale) await reseal(file, cipher, account, plain)
    return plain
  } catch {
    return null
  }
}

export async function createAccountStore(dir: string, cipher: Cipher): Promise<AccountStore> {
  const file = await openListFile(join(dir, 'accounts.json'), parseAccount)
  const ofSite = (siteId: string): Account[] =>
    file.items().filter((account) => account.siteId === siteId)
  const discard = (matches: (account: Account) => boolean): Promise<void> =>
    file.change((accounts) => ({
      items: accounts.filter((account) => !matches(account)),
      result: undefined
    }))

  return {
    recoveredFrom: file.recoveredFrom,
    list: (siteId) => ofSite(siteId).map(summarize),
    siteIds: () => [...new Set(file.items().map(({ siteId }) => siteId))],
    find(id) {
      const account = file.items().find((other) => other.id === id)
      return account && summarize(account)
    },

    async save(input) {
      const parsed = parseInput(input)
      if (!parsed.ok) return parsed
      try {
        return await file.change((accounts) => applySave(accounts, parsed.value, cipher))
      } catch {
        return fail(NOT_SAVED)
      }
    },

    async reveal(id) {
      const account = file.items().find((other) => other.id === id)
      if (!account) return fail('계정을 찾을 수 없습니다.')
      const password = await unseal(file, cipher, account)
      if (password === null) return fail(UNREADABLE)
      return { ok: true, value: { username: account.username, password } }
    },

    remove: (id) => discard((account) => account.id === id),
    removeBySite: (siteId) => discard((account) => account.siteId === siteId),
    moveSite: (from, to) =>
      file.change((accounts) => ({
        items: accounts.map((account) =>
          account.siteId === from ? { ...account, siteId: to } : account
        ),
        result: undefined
      })),

    async compare(siteId, username, password) {
      const matches = ofSite(siteId).filter((account) => account.username === username.trim())
      for (const account of matches) {
        if ((await unseal(file, cipher, account)) === password) return 'same'
      }
      return matches.length > 0 ? 'changed' : 'new'
    }
  }
}
