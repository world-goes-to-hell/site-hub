import type { WebContents } from 'electron'
import type { ToolResult } from '../../shared/agent-pipe'
import type { AgentStep } from '../../shared/agent-tools'
import type { Result, Site } from '../../shared/types'
import { ownersOf } from '../../shared/url-match'
import type { PageLog, ProblemListener } from '../views/page-log'
import { clearPartition, sitePreferences, webUrlOf } from '../views/site-contents'
import { runSteps, type PageInput } from './actions'
import { actReport, noteText, pageReport } from './agent-report'
import type { AgentScreen, ScreenOptions } from './agent-screen'
import { createAgentWindow, type AgentWindow } from './agent-window'
import { createCdp, type Cdp, type FrameInfo, type PageDialog } from './cdp'
import { createFieldMemory } from './field-memory'
import { describe, findShown, titlesIn } from './find-target'
import { loginNote } from './login-note'
import { createPageErrors } from './page-errors'
import { createPageInput } from './page-input'
import { accessIn, readFrames } from './page-probe'
import { BLOCKED_LINE, buildPage, type FrameNodes, type Page } from './page-reader'
import { captureImage, centeredRect, coveredRects, finishShot, type Rect } from './page-shot'
import { accessOf, allowKey, stricter, type Access } from './policy'
import { guardScreen } from './screen-guard'
import { secretForms } from './secret-forms'
import { createTraffic } from './traffic'

export interface CreateScreenDeps {
  sites(): readonly Site[]
  /** 그 사이트에 저장한 비밀번호. 화면에 나오면 가린다. */
  passwordsOf(siteId: string): Promise<readonly string[]>
  readonly log: Pick<PageLog, 'follow'>
  onNavigated(screenId: string, url: string, sameDocument: boolean): void
}

const LOAD_LIMIT_MS = 20_000
/** 로그인 칸을 찾아 채우는 동안 기다린다. */
const FILL_MS = 400
const NOTE_LIMIT = 20
const READ_ONLY = '운영 화면이라 읽기와 캡처만 할 수 있습니다.'
const UNKNOWN =
  '등록하지 않은 주소라 막았습니다. 필요하면 사용자에게 AI 창 위쪽의 "이 주소 허용"을 눌러 달라고 하세요.'
const CLOSED = '이 화면은 AI가 읽거나 조작할 수 없습니다.'
const DIALOG_NAMES: Readonly<Record<string, string>> = {
  alert: '알림 창',
  confirm: '확인 창',
  prompt: '입력 창'
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

class SiteAgentScreen implements AgentScreen {
  readonly contents: WebContents
  private readonly window: AgentWindow
  private readonly cdp: Cdp
  private readonly input: PageInput
  private readonly unfollow: () => void
  private readonly attached: Promise<void>
  /** 이 창에서 사용자가 허용한 주소. */
  private allowed: readonly string[] = []
  private blocked: string | null = null
  private secrets: readonly string[] = []
  /** 다음 답에 함께 적을 일. */
  private notes: readonly string[] = []
  /** AI에게 보낸 ref와 그때의 역할과 이름. */
  private known: ReadonlyMap<string, string> = new Map()
  private readonly traffic = createTraffic()
  private readonly rememberFields = createFieldMemory()
  /** AI가 마지막으로 본 줄. 다음 변경분은 여기에서 센다. */
  private seen: readonly string[] | null = null
  private isRunning = false
  private acceptsDialogs = false
  private waiting: PageDialog | null = null
  private onStayed: () => void = () => undefined
  private isClosed = false

  constructor(
    private readonly options: ScreenOptions,
    private readonly deps: CreateScreenDeps
  ) {
    const { site, partition } = options
    this.window = createAgentWindow(`AI 조작 - ${site.name}`, sitePreferences(site.id, partition), {
      onStop: () => options.onStop(),
      onResume: () => options.onResume(),
      onAllow: (blocked) => this.allow(blocked),
      onClose: () => {
        options.onStop()
        options.onClosed()
      }
    })
    this.contents = this.window.view.webContents
    guardScreen(this.contents, {
      window: this.window.window,
      onNavigated: (url, sameDocument) => deps.onNavigated(options.id, url, sameDocument),
      note: (text) => this.note(text),
      canShow: (url) => this.accessFrom(url) !== 'none',
      askLeave: () => (this.isRunning ? () => this.acceptsDialogs : undefined)
    })
    this.unfollow = deps.log.follow(this.contents, (...problem) => this.onProblem(...problem))
    const errors = createPageErrors((text, frames) => {
      const accesses = frames?.map(({ url }, at) =>
        this.accessOf({ url, creatorUrl: frames[at + 1]?.url ?? null, parentKey: '' })
      )
      if (!accesses || accesses.reduce(stricter) === 'none') return
      this.note(noteText('화면 오류', text, this.secrets))
    })
    this.cdp = createCdp(this.contents, {
      onDialog: (dialog) => this.onDialog(dialog),
      onDialogClosed: () => {
        this.waiting = null
      },
      onEvent: (method, params, sessionId) => {
        this.traffic.onEvent(method, params)
        errors.onEvent(method, params, sessionId)
        if (method === 'Page.fileChooserOpened') this.note('파일 선택 창을 막았습니다. 파일 올리기는 지원하지 않습니다.')
      },
      onGone: () => options.onClosed()
    })
    this.input = createPageInput(this.cdp, {
      traffic: this.traffic,
      isLoading: () => this.contents.isLoadingMainFrame(),
      isLoadingAny: () => this.contents.isLoading(),
      acceptDialogs: (accept) => {
        this.acceptsDialogs = accept
      }
    })
    this.attached = this.contents.loadURL('about:blank').then(() => this.cdp.attach())
    // 연결하지 못한 화면을 남겨 두면 같은 사이트를 다시 열 수 없다.
    this.attached.catch(() => options.onClosed())
    this.update()
  }

  load(url: string): Promise<string> {
    return this.busy(async () => {
      await this.attached
      await this.go(url)
      await sleep(FILL_MS)
      const { page, nodes } = await this.look()
      this.seen = page.lines
      const login = loginNote(nodes, this.options.site.env, this.options.accountId !== null)
      if (login) this.note(login)
      return this.report(page)
    })
  }

  read(filter?: string): Promise<string> {
    return this.busy(async () => {
      const { page } = await this.look()
      this.seen = page.lines
      return this.report(page, filter)
    })
  }

  act(steps: readonly AgentStep[], signal: AbortSignal, shot?: string): Promise<ToolResult> {
    return this.busy(async () => {
      const before = this.seen ?? (await this.look()).page.lines
      const result = await runSteps(steps, {
        page: async () => (await this.look()).page,
        check: (frameKey) => this.check(frameKey),
        input: this.input,
        stopped: () => signal.aborted || this.options.isStopped(),
        now: () => Date.now(),
        seen: this.known
      })
      // 화면을 읽지 못해도, 이미 한 동작의 결과는 알려야 두 번 보내지 않는다.
      const last = await this.look().catch(() => null)
      const page = last?.page ?? null
      this.seen = page?.lines ?? null
      const text = actReport({
        url: this.url(),
        // 화면 안의 일부가 막힌 것은 읽을 때 이미 알렸다.
        notes: this.takeNotes(page?.isBlocked ?? false),
        secrets: this.secrets,
        before,
        after: page?.lines ?? null,
        result
      })
      result.reads?.forEach((read) => this.told(text, read.page))
      this.told(text, page)
      if (shot === undefined) return { text }
      if (signal.aborted || this.options.isStopped()) return { text: `${text}\n중지되어 캡처하지 않았습니다.` }
      // 실패했으면 왜 그런지 볼 수 있게 화면 전체를 찍는다.
      const target = shot === 'page' || !result.ok ? undefined : shot
      const taken = await this.capture(target).catch((error: Error) => ({ text: error.message }))
      return 'image' in taken
        ? { ...taken, text: [text, taken.text ?? []].flat().join('\n') }
        : { text: `${text}\n캡처하지 못했습니다: ${taken.text}` }
    })
  }

  shot(target?: string): Promise<ToolResult> {
    return this.busy(() => this.capture(target))
  }

  private async capture(target?: string): Promise<ToolResult> {
    const first = await this.look()
    if (first.page.isBlocked) return { text: this.report(first.page) }
    const spot = target === undefined ? undefined : await this.spotOf(first.page, target)
    if (spot && 'reason' in spot) return { text: spot.reason }
    // 찍는 동안 화면이 움직일 수 있어, 앞뒤에서 잰 자리를 모두 가린다.
    const before = await this.look()
    const covered = await coveredRects(this.cdp, before.nodes, this.secrets)
    const image = await captureImage(this.cdp)
    const after = await this.look()
    if (after.page.isBlocked) return { text: this.report(after.page) }
    const moved = await coveredRects(this.cdp, after.nodes, this.secrets)
    const shown = finishShot(image, this.window.size(), [...covered, ...moved], spot?.rect)
    return { image: shown, ...(spot ? { text: `캡처한 요소: ${spot.title}` } : {}) }
  }

  update(): void {
    if (this.isClosed) return
    const { id, name, env } = this.options.site
    const site = this.deps.sites().find((each) => each.id === id)
    this.window.show({
      site: site?.name ?? name,
      env: (site?.env ?? env) === 'dev' ? 'dev' : 'prod',
      stopped: this.options.isStopped(),
      blocked: this.blocked
    })
  }

  async close(): Promise<void> {
    if (this.isClosed) return
    this.isClosed = true
    this.unfollow()
    this.cdp.dispose()
    this.window.destroy()
    await clearPartition(this.options.partition)
  }

  /** AI의 요청을 처리하는 동안 뜬 확인 창에는 대신 답한다. */
  private async busy<T>(task: () => Promise<T>): Promise<T> {
    this.isRunning = true
    this.acceptsDialogs = false
    if (this.waiting) this.onDialog(this.waiting)
    try {
      await this.refreshSecrets()
      return await task()
    } finally {
      this.isRunning = false
      this.acceptsDialogs = false
    }
  }

  /** 비밀번호를 바꾸면 앞의 것도 계속 가린다. */
  private async refreshSecrets(): Promise<void> {
    const passwords = await this.deps.passwordsOf(this.options.site.id)
    this.secrets = [...new Set([...this.secrets, ...passwords.flatMap(secretForms)])]
  }

  private onProblem(...[kind, text, source]: Parameters<ProblemListener>): void {
    // 콘솔 오류는 어느 화면의 것인지 알 수 있는 CDP에서 받는다.
    if (kind === 'errors' || this.accessFrom(source) === 'none') return
    this.note(noteText('실패한 요청', text, this.secrets))
  }

  /**
   * 그 주소의 화면에서 온 글자를 다룰 권한. 확인 창이 떠 있으면 frame을 새로 읽을 수 없어 마지막 목록으로 본다.
   * 어디에서 왔는지 모르면 막는다.
   */
  private accessFrom(source: string | null): Access {
    if (source === null) return 'none'
    const url = source.split('#')[0]
    const frames = this.cdp.lastFrames()
    const own = this.accessOf({ url, creatorUrl: this.url(), parentKey: '' })
    return frames
      .filter((frame) => frame.url.split('#')[0] === url)
      .map((frame) => accessIn(frames, frame, (each) => this.accessOf(each)))
      .reduce(stricter, stricter(this.mainAccess(), own))
  }

  private onDialog(dialog: PageDialog): void {
    this.waiting = this.isRunning ? null : dialog
    if (!this.isRunning) return
    const { type, message } = dialog
    const access = this.accessFrom(dialog.url)
    const isAccepted = this.acceptsDialogs && access === 'control'
    if (type === 'beforeunload') {
      if (!isAccepted) {
        this.note('저장하지 않은 내용이 있어 화면을 떠나지 않았습니다. 떠나려면 accept를 준 click을 쓰거나 close 뒤에 다시 여세요.')
        this.onStayed()
      }
    } else {
      const answered = type === 'alert' ? '닫음' : isAccepted ? '확인을 누름' : '취소를 누름'
      const shown = access === 'none' ? '막힌 화면의 문구라 전하지 않습니다' : message
      this.note(`${noteText(DIALOG_NAMES[type] ?? '창', shown, this.secrets)} (${answered})`)
      // 클릭 하나로 확인을 누르는 창은 하나뿐이다.
      if (type !== 'alert') this.acceptsDialogs = false
    }
    dialog.answer(type === 'alert' || isAccepted)
  }

  private async go(url: string): Promise<void> {
    const stayed = new Promise<void>((resolve) => {
      this.onStayed = resolve
    })
    // 실패한 이유는 did-fail-load가 알린다. 끝나지 않는 화면은 지금까지 나온 것을 읽는다.
    const loaded = this.contents.loadURL(url).catch(() => undefined)
    await Promise.race([loaded, stayed, sleep(LOAD_LIMIT_MS)])
  }

  private url(): string {
    return this.isClosed || this.contents.isDestroyed() ? '' : webUrlOf(this.contents)
  }

  private accessOf(frame: Pick<FrameInfo, 'url' | 'creatorUrl' | 'parentKey'>): Access {
    // 최상위의 빈 화면은 앞서 열려 있던 화면이 만든 것이다.
    const creator = frame.parentKey === null ? this.url() : frame.creatorUrl
    return accessOf(frame.url, creator, this.deps.sites(), this.allowed)
  }

  private mainAccess(): Access {
    const url = this.url()
    return this.accessOf({ url, creatorUrl: null, parentKey: null })
  }

  private async look(): Promise<{ page: Page; nodes: readonly FrameNodes[] }> {
    const nodes = this.rememberFields(
      await readFrames(this.cdp, (frame) => this.accessOf(frame)),
      this.secrets
    )
    await this.findBlocked()
    return { nodes, page: buildPage(nodes, this.secrets) }
  }

  /** 운영과 공통으로 등록한 주소는 사용자도 여기에서 허용할 수 없다. */
  private async findBlocked(): Promise<void> {
    const sites = this.deps.sites()
    const urls = (await this.cdp.frames())
      .filter((frame) => this.accessOf(frame) === 'none')
      .map(({ url }) => url)
      .filter((url) => ownersOf(url, sites).every((owner) => owner?.env !== 'common'))
    const blocked = urls.map(allowKey).find((key) => key !== null) ?? null
    if (blocked === this.blocked) return
    this.blocked = blocked
    this.update()
  }

  private allow(blocked: unknown): void {
    if (this.blocked === null || blocked !== this.blocked) return
    this.allowed = [...this.allowed, this.blocked]
    this.blocked = null
    this.update()
  }

  private async check(frameKey: string): Promise<Result<null>> {
    const frames = await this.cdp.frames()
    const frame = frames.find(({ key }) => key === frameKey)
    if (!frame) return { ok: false, reason: '화면이 바뀌었습니다. 다시 읽으세요.' }
    const access = accessIn(frames, frame, (each) => this.accessOf(each))
    if (access === 'control') return { ok: true, value: null }
    if (access === 'read') return { ok: false, reason: READ_ONLY }
    return { ok: false, reason: this.blocked === null ? CLOSED : UNKNOWN }
  }

  private async spotOf(
    page: Page,
    target: string
  ): Promise<{ reason: string } | { rect: Rect; title: string }> {
    const found = findShown(page.elements, target, this.known)
    if (!found.ok) return { reason: [found.reason, ...(found.candidates ?? [])].join('\n') }
    const { frameKey, nodeId } = found.value
    const frame = (await this.cdp.frames()).find(({ key }) => key === frameKey)
    if (!frame) return { reason: '화면이 바뀌었습니다. 다시 읽으세요.' }
    const rect = await centeredRect(this.cdp, nodeId, frame)
    return rect
      ? { rect, title: describe(found.value) }
      : { reason: '화면에 보이지 않는 요소입니다.' }
  }

  private note(text: string): void {
    if (this.notes.includes(text)) return
    this.notes = [...this.notes, text].slice(-NOTE_LIMIT)
  }

  private takeNotes(isBlocked: boolean): readonly string[] {
    const { notes } = this
    this.notes = []
    return isBlocked ? [...notes, this.blocked === null ? CLOSED : UNKNOWN] : notes
  }

  private report(page: Page, filter?: string): string {
    const notes = this.takeNotes(page.lines.includes(BLOCKED_LINE))
    const { lines } = page
    return this.told(pageReport({ url: this.url(), notes, secrets: this.secrets, lines, filter }), page)
  }

  /** AI가 보게 된 요소를 적어 둔다. 누르기 전에 내용이 그대로인지 견준다. */
  private told(text: string, page: Page | null): string {
    this.known = new Map([...this.known, ...titlesIn(text, page?.elements ?? [])])
    return text
  }
}

export function createAgentScreen(options: ScreenOptions, deps: CreateScreenDeps): AgentScreen {
  return new SiteAgentScreen(options, deps)
}
