import { isOriginChange } from '../shared/site-rules'
import type { Result, Site, SiteInput } from '../shared/types'
import { parseWebUrl } from '../shared/url-match'
import { webOriginOf } from '../shared/web-account'
import type { AccountStore } from './store/account-store'
import type { ScreenStore } from './store/screen-store'
import { parseSiteInput, type SiteStore } from './store/site-store'

export interface SiteServiceDeps {
  readonly sites: Pick<SiteStore, 'list' | 'create' | 'update' | 'remove' | 'reorder'>
  readonly accounts: Pick<AccountStore, 'list' | 'siteIds' | 'removeBySite' | 'moveSite'>
  readonly screens: Pick<ScreenStore, 'removeSite'>
  readonly views: {
    openSite(site: Site, url?: string): void
    openAccount(site: Site, account: { id: string; label: string } | null): void
    closeSite(siteId: string): void
    clearSiteData(siteId: string): Promise<void>
  }
  onChange(): void
}

export interface SiteService {
  hasAccounts(siteId: string): boolean
  open(siteId: string, url?: string): Result<null>
  /** 로그인 공간을 따로 쓰는 탭을 연다. accountId가 null이면 새로 로그인이다. */
  openAccount(siteId: string, accountId: string | null): Result<null>
  create(input: SiteInput): Promise<Result<Site>>
  update(id: string, input: SiteInput, keepAccounts: boolean): Promise<Result<Site>>
  remove(id: string): Promise<Result<null>>
  /** 지우거나 옮기는 중이라 열면 안 되는 사이트다. */
  isWiping(siteId: string): boolean
  reorder(ids: readonly string[]): Promise<Result<null>>
  /** 사이트를 지우거나 옮기는 작업과 겹치지 않게 차례로 실행하고, 끝나면 onChange를 부른다. */
  inOrder<T>(task: () => Promise<T>): Promise<T>
}

const DONE: Result<null> = { ok: true, value: null }

function fail<T>(reason: string): Result<T> {
  return { ok: false, reason }
}

async function attempt(step: () => Promise<void>, reason: string): Promise<Result<null>> {
  try {
    await step()
    return DONE
  } catch {
    return fail(reason)
  }
}

/** 사이트, 계정, 로그인 공간을 함께 바꾸는 작업의 순서를 지킨다. */
class OrderedSiteService implements SiteService {
  /** 데이터를 지우는 중인 사이트. 그 사이에 열면 지운 쿠키가 다시 생긴다. */
  private wiping: ReadonlySet<string> = new Set()
  private tail: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: SiteServiceDeps) {}

  hasAccounts(siteId: string): boolean {
    return this.deps.accounts.list(siteId).length > 0
  }

  open(siteId: string, url?: string): Result<null> {
    const site = this.find(siteId)
    if (!site || this.wiping.has(siteId)) return fail('사이트를 열 수 없습니다.')
    if (url !== undefined && !parseWebUrl(url)) return fail('열 수 없는 주소입니다.')
    this.deps.views.openSite(site, url)
    return DONE
  }

  openAccount(siteId: string, accountId: string | null): Result<null> {
    const site = this.find(siteId)
    if (!site || this.wiping.has(siteId)) return fail('사이트를 열 수 없습니다.')
    if (accountId === null) {
      this.deps.views.openAccount(site, null)
      return DONE
    }
    const account = this.deps.accounts.list(siteId).find(({ id }) => id === accountId)
    if (!account) return fail('이 사이트에 저장한 계정이 아닙니다.')
    this.deps.views.openAccount(site, { id: account.id, label: account.label })
    return DONE
  }

  create(input: SiteInput): Promise<Result<Site>> {
    return this.inOrder(() => this.deps.sites.create(input))
  }

  update(id: string, input: SiteInput, keepAccounts: boolean): Promise<Result<Site>> {
    return this.inOrder(async () => {
      const parsed = parseSiteInput(input)
      if (!parsed.ok) return parsed
      const before = this.find(id)
      const moved = before && isOriginChange(before.url, parsed.value.url)
      return moved ? this.move(id, input, keepAccounts) : this.deps.sites.update(id, input)
    })
  }

  isWiping(siteId: string): boolean {
    return this.wiping.has(siteId)
  }

  remove(id: string): Promise<Result<null>> {
    return this.inOrder(async () => {
      if (!this.find(id)) return fail('삭제할 사이트를 찾을 수 없습니다.')
      return this.whileClosed(id, async () => {
        const wiped = await this.wipe(id)
        if (!wiped.ok) return wiped
        const removed = await attempt(
          () => this.deps.sites.remove(id),
          '저장한 계정과 로그인 정보는 지웠지만 사이트를 목록에서 지우지 못했습니다. 다시 시도하세요.'
        )
        // 바로 가기를 지우지 못해도 사이트는 지워진 것이다. 남은 것은 화면에 보이지 않는다.
        if (removed.ok) await this.deps.screens.removeSite(id)
        return removed
      })
    })
  }

  reorder(ids: readonly string[]): Promise<Result<null>> {
    return this.inOrder(() =>
      attempt(() => this.deps.sites.reorder([...ids]), '사이트 순서를 저장하지 못했습니다.')
    )
  }

  inOrder<T>(task: () => Promise<T>): Promise<T> {
    const done = this.tail.then(task).finally(async () => {
      await this.adoptAccounts()
      this.deps.onChange()
    })
    this.tail = done.catch(() => undefined)
    return done
  }

  /**
   * 주소줄로 연 주소에 저장한 계정을, 그 주소를 등록한 사이트로 옮긴다.
   * 그대로 두면 채우지도 지우지도 못하는 비밀번호가 남는다. 실패하면 다음 작업 뒤에 다시 한다.
   */
  private async adoptAccounts(): Promise<void> {
    const { accounts, sites } = this.deps
    for (const from of accounts.siteIds()) {
      const origin = webOriginOf(from)
      const site = sites.list().find(({ url }) => origin !== null && parseWebUrl(url)?.origin === origin)
      if (site) await accounts.moveSite(from, site.id).catch(() => undefined)
    }
  }

  private find(id: string): Site | undefined {
    return this.deps.sites.list().find((site) => site.id === id)
  }

  private async whileClosed<T>(siteId: string, task: () => Promise<T>): Promise<T> {
    this.wiping = new Set([...this.wiping, siteId])
    try {
      this.deps.views.closeSite(siteId)
      return await task()
    } finally {
      this.wiping = new Set([...this.wiping].filter((id) => id !== siteId))
    }
  }

  /** 비밀번호를 먼저 지운다. 어느 단계에서 실패해도 사이트 항목이 남아 다시 시도할 수 있다. */
  private async wipe(siteId: string): Promise<Result<null>> {
    const { accounts, views } = this.deps
    const removed = await attempt(
      () => accounts.removeBySite(siteId),
      '저장한 계정을 지우지 못했습니다. 잠시 뒤 다시 시도하세요.'
    )
    if (!removed.ok) return removed
    return attempt(
      () => views.clearSiteData(siteId),
      '저장한 계정은 지웠지만 로그인 정보를 지우지 못했습니다. 다시 시도하세요.'
    )
  }

  /** 새 주소를 저장하기 전에 지운다. 순서가 반대면 옛 비밀번호가 새 서버에 입력될 수 있다. */
  private move(id: string, input: SiteInput, keepAccounts: boolean): Promise<Result<Site>> {
    return this.whileClosed(id, async () => {
      if (keepAccounts) return this.deps.sites.update(id, input)
      const wiped = await this.wipe(id)
      if (!wiped.ok) return wiped
      const updated = await this.deps.sites.update(id, input)
      return updated.ok
        ? updated
        : fail(`${updated.reason} 저장한 계정과 로그인 정보는 이미 지웠습니다.`)
    })
  }
}

export function createSiteService(deps: SiteServiceDeps): SiteService {
  return new OrderedSiteService(deps)
}
