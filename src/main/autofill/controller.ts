import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { AccountChoice, SavePrompt } from '../../shared/ipc-shell'
import { SITE_CHANNEL, screenKey, type Credential, type FillOptions } from '../../shared/ipc-site'
import { ACCOUNT_LIMITS, type Result, type Site } from '../../shared/types'
import { canAutofill } from '../../shared/url-match'
import { webAccountId, webOriginOf } from '../../shared/web-account'
import type { AccountStore } from '../store/account-store'
import { fail, isFilled, isRecord } from '../store/list-file'
import { isSameOrganization } from '../views/same-site'

/** WebFrameMain에서 쓰는 부분. */
export interface SiteFrame {
  readonly url: string
  /** 실제 보안 출처. sandbox로 격리한 문서는 주소와 상관없이 'null'이다. */
  readonly origin: string
  /** 이 frame을 담은 frame. 최상위면 null이다. */
  readonly parent: SiteFrame | null
  readonly detached: boolean
  isDestroyed(): boolean
  send(channel: string, ...args: unknown[]): void
}

/** WebContents에서 쓰는 부분. */
export interface SiteContents {
  readonly mainFrame: SiteFrame
  isDestroyed(): boolean
}

/** 사이트를 보여 주는 화면. 탭이거나 탭이 띄운 팝업이다. */
export interface SiteTab {
  readonly id: string
  /** null이면 임시 탭이다. */
  readonly siteId: string | null
  readonly contents: SiteContents
  /** 팝업이면 띄운 탭. 팝업의 저장 제안은 이 탭에 보여 준다. */
  readonly parent?: SiteTab
  /** 저장 확인을 띄울 곳이 없는 화면(빠른 채팅). 채우기만 한다. */
  readonly fillOnly?: boolean
  /** 다른 계정으로 연 탭이면 고른 계정이고, 새로 로그인이면 null이다. 보통 탭에는 없다. */
  readonly accountId?: string | null
}

export interface AutofillDeps {
  sites(): readonly Site[]
  readonly accounts: Pick<AccountStore, 'list' | 'siteIds' | 'reveal' | 'compare' | 'save'>
  /** 열려 있는 탭이나 팝업의 화면이 아니면 null이다. */
  tabOf(contents: SiteContents): SiteTab | null
  activeTab(): SiteTab | null
  onChange(): void
  onNotice(notice: string): void
}

export interface AutofillController {
  onFormFound(contents: SiteContents, frame: SiteFrame | null): Promise<void>
  /** 알렸던 로그인 입력칸이 화면에서 사라졌다. */
  onFormGone(contents: SiteContents, frame: SiteFrame | null): void
  /** credential은 페이지가 보낸 값이므로 형식을 믿지 않는다. */
  onSubmitted(contents: SiteContents, frame: SiteFrame | null, credential: unknown): Promise<void>
  /** 탭이나 팝업이 이동한 뒤에 부른다. 문서가 바뀌지 않은 이동이면 sameDocument가 true다. */
  onNavigated(screenId: string, url: string, sameDocument: boolean): void
  /** 사이트나 탭이 바뀐 뒤에 부른다. 더는 쓸 수 없는 비밀번호를 버린다. */
  sync(): void
  /** 보고 있는 탭에 사용자가 고른 계정을 채운다. */
  fill(accountId: string): Promise<Result<null>>
  /** promptId가 지금 보이는 제안의 것이 아니면 저장하지 않는다. */
  answerSavePrompt(promptId: string, save: boolean): Promise<Result<null>>
  dismissAccountChoice(): void
  /** 사용자가 계정 관리에서 고친 아이디는 더 묻지 않는다. */
  forgetPrompts(siteId: string, usernames: readonly string[]): void
  /** 보고 있는 탭의 것만 돌려준다. 비밀번호는 넣지 않는다. */
  savePrompt(): SavePrompt | null
  accountChoice(): AccountChoice | null
  /** 보고 있는 탭에서 관리할 계정이 붙은 id. 등록한 사이트의 id이거나 web-account의 id다. */
  accountsId(): string | null
}

/** 자동 입력을 해도 되는 것으로 확인된 화면. */
interface Place {
  /** 탭이나 팝업의 id. */
  readonly screenId: string
  /** 저장 제안을 보여 줄 탭. 로그인 직후 팝업이 닫혀도 남는다. */
  readonly owner: SiteTab
  /** 계정이 붙은 id. 임시 탭이면 web-account의 id다. */
  readonly siteId: string
  readonly contents: SiteContents
  readonly frame: SiteFrame
  readonly url: string
}

/** 로그인 입력칸이 보인다고 알린 화면. 이동하면 버리므로 같은 객체면 같은 화면이다. */
interface LoginScreen {
  readonly url: string
  readonly frame: SiteFrame
  readonly contents: SiteContents
}

interface Candidate extends Credential, SavePrompt {
  readonly place: Place
}

/** 저장하지 않겠다고 답한 값. 비밀번호 대신 지문만 남긴다. */
interface Declined {
  readonly screen: string
  readonly digests: ReadonlySet<string>
}

const DONE: Result<null> = { ok: true, value: null }
const LEFT_LOGIN = '로그인 화면이 아니어서 계정을 입력하지 않았습니다.'
const NOTHING_TO_SAVE = '저장할 계정이 없습니다. 다시 로그인하세요.'

function parseCredential(raw: unknown): Credential | null {
  if (!isRecord(raw)) return null
  const { username, password } = raw
  if (!isFilled(username) || username.length > ACCOUNT_LIMITS.username) return null
  if (typeof password !== 'string' || !password) return null
  if (password.length > ACCOUNT_LIMITS.password) return null
  return { username: username.trim(), password }
}

function without<T>(map: ReadonlyMap<string, T>, removed: string): ReadonlyMap<string, T> {
  return new Map([...map].filter(([id]) => id !== removed))
}

/** frame을 담고 있는 frame들. 가까운 것부터다. */
function outerFrames(frame: SiteFrame): SiteFrame[] {
  return frame.parent ? [frame.parent, ...outerFrames(frame.parent)] : []
}

/**
 * frame이 화면의 main frame이거나, 거기까지 모두 같은 출처로 이어진 frame인지 본다.
 * 다른 출처의 iframe과, 다른 출처 화면에 끼워 넣은 로그인 화면에는 계정을 주지 않는다.
 */
function isOwnFrame(main: SiteFrame, frame: SiteFrame): boolean {
  const { origin } = frame
  return [frame, ...outerFrames(frame)].every(
    (each) => each.origin === origin && URL.parse(each.url)?.origin === origin
  ) && (frame === main || outerFrames(frame).includes(main))
}

/** 계정을 다뤄도 되는 frame일 때만 그 주소. 프로세스가 끝난 화면은 읽는 것만으로 오류가 난다. */
function liveUrl(contents: SiteContents, frame: SiteFrame | null): string | null {
  try {
    if (contents.isDestroyed() || !frame || frame.isDestroyed() || frame.detached) return null
    return isOwnFrame(contents.mainFrame, frame) ? frame.url : null
  } catch {
    return null
  }
}

/** 묻지 않고 채울 계정. 고른 계정이 있는 탭은 그것만, 보통 탭은 하나뿐일 때다. */
function automaticAccount({ accountId }: SiteTab, ids: readonly string[]): string | null {
  if (accountId === undefined) return ids.length === 1 ? ids[0] : null
  return accountId !== null && ids.includes(accountId) ? accountId : null
}

/** url의 화면에서 siteId의 계정을 써도 되는지 본다. */
function isOwnUrl(url: string, siteId: string, sites: readonly Site[]): boolean {
  return webOriginOf(siteId) === null
    ? canAutofill(url, siteId, sites)
    : webAccountId(url, sites) === siteId
}

function mainFrameOf(contents: SiteContents): SiteFrame | null {
  try {
    return contents.mainFrame
  } catch {
    return null
  }
}

class SiteAutofill implements AutofillController {
  /** 탭이나 팝업마다 보이는 로그인 화면. */
  private screens: ReadonlyMap<string, LoginScreen> = new Map()
  /** 계정 고르기 띠를 닫은 탭. 다른 화면으로 이동하면 다시 보여 준다. */
  private dismissed: ReadonlySet<string> = new Set()
  /** 탭마다 저장할지 묻는 중인 값. 비밀번호가 있으므로 앱 화면에 그대로 보내지 않는다. */
  private pending: ReadonlyMap<string, Candidate> = new Map()
  /** 탭마다 마지막으로 제출한 값의 번호. */
  private latest: ReadonlyMap<string, string> = new Map()
  /** 탭이나 팝업마다 저장하지 않겠다고 답한 값. */
  private declined: ReadonlyMap<string, Declined> = new Map()
  private readonly digestKey = randomBytes(32)

  constructor(private readonly deps: AutofillDeps) {}

  async onFormFound(contents: SiteContents, frame: SiteFrame | null): Promise<void> {
    const place = this.locate(contents, frame)
    if (!place) return
    this.remember(place)
    const ids = this.deps.accounts.list(place.siteId).map(({ id }) => id)
    const picked = automaticAccount(place.owner, ids)
    if (picked === null) return this.deps.onChange()
    const sent = await this.deliver(place, picked, false)
    if (!sent.ok && sent.reason !== LEFT_LOGIN) this.deps.onNotice(sent.reason)
  }

  onFormGone(contents: SiteContents, frame: SiteFrame | null): void {
    const tab = this.deps.tabOf(contents)
    if (!tab || !frame || this.screens.get(tab.id)?.frame !== frame) return
    this.screens = without(this.screens, tab.id)
    this.deps.onChange()
  }

  async onSubmitted(
    contents: SiteContents,
    frame: SiteFrame | null,
    credential: unknown
  ): Promise<void> {
    const submitted = parseCredential(credential)
    const place = this.locate(contents, frame)
    if (!submitted || !place || place.owner.fillOnly) return
    const { siteId, screenId } = place
    const tabId = place.owner.id
    const { username, password } = submitted
    const id = randomUUID()
    this.latest = new Map([...this.latest, [tabId, id]])
    this.drop(tabId)
    if (this.declined.get(screenId)?.digests.has(this.digest(submitted))) return
    const kind = await this.deps.accounts.compare(siteId, username, password)
    if (kind === 'same' || this.latest.get(tabId) !== id || !this.isCurrent(place)) return
    this.pending = new Map([...this.pending, [tabId, { id, siteId, username, password, kind, place }]])
    this.deps.onChange()
  }

  onNavigated(screenId: string, url: string, sameDocument: boolean): void {
    if (this.declined.get(screenId)?.screen !== screenKey(url)) {
      this.declined = without(this.declined, screenId)
    }
    // 페이지는 주소를 바꾸지 않고도 이동 기록을 고칠 수 있다. 화면은 그대로다.
    if (sameDocument && this.screens.get(screenId)?.url === url) return
    this.screens = without(this.screens, screenId)
    this.dismissed = new Set([...this.dismissed].filter((id) => id !== screenId))
  }

  sync(): void {
    this.pending = new Map([...this.pending].filter(([, { place }]) => this.isCurrent(place)))
    this.screens = new Map(
      [...this.screens].filter(([id, { contents }]) => this.deps.tabOf(contents)?.id === id)
    )
  }

  async fill(accountId: string): Promise<Result<null>> {
    const tab = this.deps.activeTab()
    const place = tab && this.onScreen(tab)
    return place ? this.deliver(place, accountId, true) : fail(LEFT_LOGIN)
  }

  /**
   * 확인부터 저장 요청까지 중간에 기다리지 않는다. 기다리는 동안 사이트를 지우거나 옮기면
   * 계정을 지운 뒤에 비밀번호가 저장된다.
   */
  async answerSavePrompt(promptId: string, save: boolean): Promise<Result<null>> {
    const candidate = this.shownCandidate()
    if (candidate?.id !== promptId) return save ? fail(NOTHING_TO_SAVE) : DONE
    if (!save) this.decline(candidate)
    const saving = save ? this.store(candidate) : DONE
    this.drop(candidate.place.owner.id)
    return saving
  }

  dismissAccountChoice(): void {
    const tab = this.deps.activeTab()
    if (!tab) return
    this.dismissed = new Set([...this.dismissed, tab.id])
    this.deps.onChange()
  }

  forgetPrompts(siteId: string, usernames: readonly string[]): void {
    const kept = [...this.pending].filter(
      ([, candidate]) => candidate.siteId !== siteId || !usernames.includes(candidate.username)
    )
    if (kept.length === this.pending.size) return
    this.pending = new Map(kept)
    this.deps.onChange()
  }

  savePrompt(): SavePrompt | null {
    const shown = this.shownCandidate()
    if (!shown) return null
    const { id, siteId, username, kind } = shown
    const prompt = { id, siteId, username, kind }
    if (kind !== 'changed') return prompt
    const saved = this.deps.accounts.list(siteId).find((account) => account.username === username)
    return saved ? { ...prompt, label: saved.label } : prompt
  }

  accountChoice(): AccountChoice | null {
    const tab = this.deps.activeTab()
    // 계정을 골라 연 탭은 다른 계정을 권하지 않는다.
    if (!tab || this.dismissed.has(tab.id) || typeof tab.accountId === 'string') return null
    const siteId = this.onScreen(tab)?.siteId
    const accounts = siteId === undefined ? [] : this.deps.accounts.list(siteId)
    // 새로 로그인 탭은 하나뿐이어도 채우지 않았으므로 고를 수 있게 보여 준다.
    const least = tab.accountId === null ? 1 : 2
    return siteId !== undefined && accounts.length >= least ? { siteId, accounts } : null
  }

  accountsId(): string | null {
    const tab = this.deps.activeTab()
    if (!tab || tab.siteId !== null) return tab?.siteId ?? null
    const { accounts } = this.deps
    const url = liveUrl(tab.contents, mainFrameOf(tab.contents))
    const own = url === null ? null : webAccountId(url, this.deps.sites())
    if (url === null || own === null || accounts.list(own).length > 0) return own
    // 로그인 화면의 주소가 따로 있는 사이트에서도 저장한 계정을 찾을 수 있게 한다.
    const related = accounts.siteIds().find((id) => {
      const origin = webOriginOf(id)
      return origin !== null && isSameOrganization(new URL(url), [origin])
    })
    return related ?? own
  }

  /**
   * 등록한 사이트의 탭이나 팝업이고, 지금 주소가 그 사이트의 것일 때만 돌려준다.
   * 임시 탭이면 등록하지 않은 주소일 때만이고, 계정은 그 주소의 origin에 붙는다.
   */
  private locate(contents: SiteContents, frame: SiteFrame | null): Place | null {
    const tab = this.deps.tabOf(contents)
    const url = liveUrl(contents, frame)
    if (!tab || !frame || url === null) return null
    const { id: screenId, parent: owner = tab } = tab
    const sites = this.deps.sites()
    const siteId = tab.siteId ?? webAccountId(url, sites)
    if (siteId === null) return null
    // 로그인 frame을 감싼 화면도 이 사이트의 것이어야 한다. 같은 출처에 경로로 나눈 사이트가 있다.
    const urls = [url, ...outerFrames(frame).map((outer) => outer.url)]
    return urls.every((each) => isOwnUrl(each, siteId, sites))
      ? { screenId, owner, siteId, contents, frame, url }
      : null
  }

  /**
   * 로그인 입력칸을 알린 화면이 아직 그대로일 때만 돌려준다. 안쪽 frame이 이동한 것은
   * onNavigated로 오지 않으므로 주소를 다시 비교한다.
   */
  private onScreen(tab: SiteTab): Place | null {
    const screen = this.screens.get(tab.id)
    const place = screen ? this.locate(tab.contents, screen.frame) : null
    return place && screenKey(place.url) === screenKey(screen!.url) ? place : null
  }

  private remember({ screenId, frame, contents, url }: Place): void {
    const known = this.screens.get(screenId)
    if (known?.frame === frame && known.url === url) return
    this.screens = new Map([...this.screens, [screenId, { frame, contents, url }]])
  }

  /** 복호화하는 동안 화면이 바뀔 수 있으므로 보내기 직전에 처음부터 다시 확인한다. */
  private async deliver(
    { screenId, siteId, contents, frame }: Place,
    accountId: string,
    overwrite: boolean
  ): Promise<Result<null>> {
    const { accounts } = this.deps
    const isOwned = (): boolean => accounts.list(siteId).some(({ id }) => id === accountId)
    if (!isOwned()) return fail('이 사이트에 저장한 계정이 아닙니다.')
    const screen = this.screens.get(screenId)
    const revealed = await accounts.reveal(accountId)
    const now = this.locate(contents, frame)
    const moved =
      now?.siteId !== siteId ||
      !screen ||
      this.screens.get(screenId) !== screen ||
      screenKey(now.url) !== screenKey(screen.url)
    if (moved || !isOwned()) return fail(LEFT_LOGIN)
    if (!revealed.ok) return revealed
    const { username, password } = revealed.value
    const options: FillOptions = { url: now.url, overwrite }
    try {
      frame.send(SITE_CHANNEL.fill, { username, password } satisfies Credential, options)
      return DONE
    } catch {
      return fail(LEFT_LOGIN)
    }
  }

  /** 제출한 탭(팝업이면 띄운 탭)이 열려 있고, 제출한 주소가 여전히 그 사이트의 것인지 본다. */
  private isCurrent({ owner, siteId, url }: Place): boolean {
    const tab = this.deps.tabOf(owner.contents)
    const holder = webOriginOf(siteId) === null ? siteId : null
    return tab?.id === owner.id && tab.siteId === holder && isOwnUrl(url, siteId, this.deps.sites())
  }

  /** 보고 있는 탭에서 묻는 중인 값. */
  private shownCandidate(): Candidate | null {
    const tab = this.deps.activeTab()
    const candidate = tab && this.pending.get(tab.id)
    return candidate && this.isCurrent(candidate.place) ? candidate : null
  }

  private drop(tabId: string): void {
    if (!this.pending.has(tabId)) return
    this.pending = without(this.pending, tabId)
    this.deps.onChange()
  }

  private digest({ username, password }: Credential): string {
    const value = JSON.stringify([username, password])
    return createHmac('sha256', this.digestKey).update(value).digest('base64')
  }

  /** 답하기 전에 이미 다른 화면으로 갔으면, 다음 로그인은 새로 묻는다. */
  private decline(candidate: Candidate): void {
    const { screenId, contents, frame, url } = candidate.place
    const screen = screenKey(url)
    // 프로세스가 바뀌는 이동 뒤에는 그 frame이 없으므로 화면의 main frame을 본다.
    const current = liveUrl(contents, frame) ?? liveUrl(contents, mainFrameOf(contents))
    if (current === null || screenKey(current) !== screen) return
    const digests = new Set([...(this.declined.get(screenId)?.digests ?? []), this.digest(candidate)])
    this.declined = new Map([...this.declined, [screenId, { screen, digests }]])
  }

  private async store({ siteId, username, password }: Candidate): Promise<Result<null>> {
    const { accounts } = this.deps
    const saved = accounts.list(siteId).find((account) => account.username === username)
    const target = saved ? { id: saved.id, label: saved.label } : { label: username }
    const result = await accounts.save({ ...target, siteId, username, password })
    return result.ok ? DONE : result
  }
}

export function createAutofillController(deps: AutofillDeps): AutofillController {
  return new SiteAutofill(deps)
}
