import { screenKey, type Credential, type FillOptions } from '../../shared/ipc-site'
import { fillField, findLoginFields, type LoginFields } from './login-fields'
import { isByUser, isUserActive } from './user-input'

export interface LoginHooks {
  /** 로그인 입력칸이 나타났다. 같은 화면의 같은 칸은 한 번만 알린다. */
  onFormFound(): void
  /** 알렸던 입력칸이 화면에서 사라졌다. */
  onFormGone(): void
  onSubmitted(credential: Credential): void
}

export interface LoginWatcher {
  fill(credential: Credential, options: FillOptions): void
  stop(): void
}

/** 화면이 계속 바뀌어도 이 간격보다 자주 찾지 않는다. */
const SCAN_INTERVAL_MS = 100
/** 클릭, Enter, submit이 한 번의 로그인에서 이어서 일어난다. 처음 값만 쓴다. */
const SAME_SUBMIT_MS = 1000
const WATCHED_ATTRIBUTES = ['class', 'style', 'hidden', 'disabled', 'type', 'autocomplete']
const BUTTONS = 'button, a, input[type=submit], input[type=button], input[type=image], [role=button]'
const LOGIN_TEXT = /로그인|log\s?-?in|sign\s?-?in/i

function isLoginButton(target: EventTarget | null): boolean {
  const button = target instanceof Element ? target.closest(BUTTONS) : null
  if (!button) return false
  const labels = [button, ...button.querySelectorAll('img')].flatMap((element) =>
    ['value', 'aria-label', 'title', 'alt'].map((name) => element.getAttribute(name))
  )
  return LOGIN_TEXT.test([button.textContent, ...labels].join(' '))
}

/** 이미 채웠거나 누가 고친 화면. 떠났다가 새 양식을 볼 때까지 자동으로 채우지 않는다. */
interface Handled {
  readonly password: HTMLInputElement
  readonly screen: string
  readonly left: boolean
  /** 사용자가 직접 친 값이 있다. */
  readonly typed: boolean
}

/** '#' 뒤와 검색 조건은 자동 입력 판정에 쓰지 않으므로 비교하지 않는다. */
function isSameScreen(checked: string, current: string): boolean {
  const [a, b] = [URL.parse(checked), new URL(current)]
  return a !== null && a.origin === b.origin && a.pathname === b.pathname
}

class DocumentWatcher implements LoginWatcher {
  private readonly observer = new MutationObserver(() => this.scheduleScan())
  private readonly listening = new AbortController()
  private scanTimer: number | undefined
  private reported: { readonly password: HTMLInputElement; readonly href: string } | null = null
  private handled: Handled | null = null
  /** 입력칸이 있다고 알린 뒤 사라졌다고 알리지 않았다. */
  private announced = false
  private filling = false
  private submittedAt = -Infinity

  constructor(
    private readonly view: Window,
    private readonly hooks: LoginHooks
  ) {
    this.listen()
    this.observer.observe(view.document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: WATCHED_ATTRIBUTES
    })
    this.scheduleScan()
  }

  fill(credential: Credential, { url, overwrite }: FillOptions): void {
    if (!isSameScreen(url, this.view.location.href)) return
    const fields = this.find()
    if (!fields || (!overwrite && !this.canFillQuietly(fields, credential))) return
    // 채우는 동안 화면이 입력칸을 새로 만들어도 다시 채우지 않도록 먼저 적는다.
    this.handle(fields.password, false)
    this.filling = true
    try {
      if (fields.username) fillField(fields.username, credential.username)
      // 아이디를 채우는 동안 페이지가 주소나 입력칸을 바꿀 수 있다.
      if (!isSameScreen(url, this.view.location.href)) return
      const password = this.find()?.password
      if (password) fillField(password, credential.password)
    } finally {
      this.filling = false
    }
  }

  stop(): void {
    this.listening.abort()
    this.observer.disconnect()
    this.view.clearTimeout(this.scanTimer)
  }

  private find(): LoginFields | null {
    return findLoginFields(this.view.document)
  }

  /** 이미 있는 값은 지우지 않는다. 다른 아이디가 적혀 있으면 비밀번호도 넣지 않는다. */
  private canFillQuietly({ username, password }: LoginFields, saved: Credential): boolean {
    if (this.handled !== null || password.value !== '') return false
    return !username?.value || username.value === saved.username
  }

  /** 페이지보다 먼저 받는다. 로그인 버튼이 비밀번호를 암호화해 바꿔 넣는 화면이 있다. */
  private listen(): void {
    const { signal } = this.listening
    const options = { capture: true, signal }
    const scan = (): void => this.scheduleScan()
    this.view.addEventListener('submit', (event) => this.onSubmit(event), options)
    this.view.addEventListener('keydown', (event) => this.onKeyDown(event), options)
    this.view.addEventListener('click', (event) => this.onClick(event), options)
    this.view.addEventListener('input', (event) => this.onInput(event), options)
    // 속성이 바뀌지 않고 CSS(:checked, 늦게 온 스타일)만으로 칸이 나타나는 경우.
    this.view.addEventListener('change', scan, options)
    // 스타일 파일의 load는 document까지만 전달된다.
    this.view.document.addEventListener('load', scan, options)
    this.view.document.addEventListener('DOMContentLoaded', scan, options)
    // pushState로 바뀐 주소는 다른 이벤트로 알 수 없다.
    this.view.navigation?.addEventListener('currententrychange', () => this.onMoved(), { signal })
    this.view.addEventListener('pageshow', (event) => this.onPageShow(event), options)
  }

  /** 뒤로 가기로 되살아난 화면은 main이 새 화면으로 보므로 다시 알린다. */
  private onPageShow({ persisted }: PageTransitionEvent): void {
    if (persisted) this.reported = null
    this.scheduleScan()
  }

  private scheduleScan(): void {
    if (this.scanTimer !== undefined) return
    this.scanTimer = this.view.setTimeout(() => {
      this.scanTimer = undefined
      this.scan()
    }, SCAN_INTERVAL_MS)
  }

  /** main은 이동할 때마다 화면을 잊을 수 있으므로, 돌아온 주소가 같아도 다시 알린다. */
  private onMoved(): void {
    this.noteMove()
    this.reported = null
    this.scheduleScan()
  }

  /** 다시 찾기 전에 돌아올 수도 있으므로 주소가 바뀐 적이 있는지 적어 둔다. */
  private noteMove(): void {
    if (this.handled && this.handled.screen !== screenKey(this.view.location.href)) {
      this.handled = { ...this.handled, left: true }
    }
  }

  /** 문서를 다 받기 전에는 가입 화면의 두 번째 비밀번호 칸이 아직 없을 수 있다. */
  private scan(): void {
    if (this.view.document.readyState === 'loading') return
    const { href } = this.view.location
    const password = this.find()?.password
    this.noteMove()
    if (this.handled?.left && this.handled.password !== password) this.handled = null
    if (!password) return this.withdraw()
    if (this.reported?.password === password && this.reported.href === href) return
    this.reported = { password, href }
    this.announced = true
    this.hooks.onFormFound()
  }

  private withdraw(): void {
    this.reported = null
    if (!this.announced) return
    this.announced = false
    this.hooks.onFormGone()
  }

  private handle(password: HTMLInputElement, typed: boolean): void {
    const screen = screenKey(this.view.location.href)
    const wasTyped = this.handled?.screen === screen && this.handled.typed
    this.handled = { password, screen, left: false, typed: typed || wasTyped }
  }

  private onInput(event: Event): void {
    if (this.filling) return
    const { target } = event
    const fields = this.find()
    if (fields && (target === fields.password || target === fields.username)) {
      // execCommand('insertText')가 만든 input도 isTrusted다. 사용자가 실제로 움직였는지 함께 본다.
      this.handle(fields.password, isByUser(event) && isUserActive(this.view))
    }
  }

  /** requestSubmit()도 브라우저가 만든 submit을 일으키므로, 사용자가 한 일이 있는지 따로 본다. */
  private onSubmit(event: Event): void {
    if (!isByUser(event) || !(this.handled?.typed || isUserActive(this.view))) return
    const fields = this.find()
    if (fields && fields.password.form === event.target) this.report(fields)
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.isComposing || !isByUser(event)) return
    const fields = this.find()
    if (fields && event.target === fields.password) this.report(fields)
  }

  private onClick(event: Event): void {
    this.scheduleScan()
    const fields = isByUser(event) && isLoginButton(event.target) ? this.find() : null
    if (fields) this.report(fields)
  }

  private report({ username, password }: LoginFields): void {
    if (!username?.value.trim() || !password.value) return
    const now = performance.now()
    if (now - this.submittedAt < SAME_SUBMIT_MS) return
    this.submittedAt = now
    this.hooks.onSubmitted({ username: username.value, password: password.value })
  }
}

/** 로그인 양식이 나타나는 것과 제출되는 것을 지켜본다. 스스로 제출하지 않는다. */
export function watchLogin(view: Window, hooks: LoginHooks): LoginWatcher {
  return new DocumentWatcher(view, hooks)
}
