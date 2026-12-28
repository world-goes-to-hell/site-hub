// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Credential, FillOptions } from '../../shared/ipc-site'
import { watchLogin, type LoginWatcher } from './login-watcher'
import { isByUser, isUserActive } from './user-input'

// jsdom에서는 사용자가 직접 한 입력을 만들 수 없다.
vi.mock('./user-input', () => ({ isByUser: vi.fn(), isUserActive: vi.fn() }))

const FORM = '<form><input id="id"><input id="pw" type="password"><button>확인</button></form>'
const SAVED: Credential = { username: 'user01', password: 'saved-pw' }

const onFormFound = vi.fn<() => void>()
const onSubmitted = vi.fn<(credential: Credential) => void>()
const onFormGone = vi.fn<() => void>()
let watcher: LoginWatcher
let navigation: EventTarget

const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(300)
const input = (id: string): HTMLInputElement => document.querySelector<HTMLInputElement>(`#${id}`)!
const values = (): string[] => [input('id').value, input('pw').value]

async function render(html: string): Promise<void> {
  document.body.innerHTML = html
  await settle()
}

function type(id: string, value: string): void {
  input(id).value = value
  input(id).dispatchEvent(new Event('input', { bubbles: true }))
}

const fill = (options: Partial<FillOptions> = {}): void =>
  watcher.fill(SAVED, { url: location.href, overwrite: false, ...options })

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  vi.mocked(isByUser).mockReturnValue(true)
  vi.mocked(isUserActive).mockReturnValue(true)
  history.replaceState(null, '', '/login')
  document.body.innerHTML = ''
  // jsdom에는 Navigation API가 없다.
  navigation = new EventTarget()
  vi.stubGlobal('navigation', navigation)
  watcher = watchLogin(window, { onFormFound, onFormGone, onSubmitted })
  // jsdom은 양식 전송을 구현하지 않는다.
  document.body.addEventListener('submit', (event) => event.preventDefault())
})

afterEach(() => {
  watcher.stop()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('양식 찾기', () => {
  test('나중에 생긴 양식을 한 번만 알린다', async () => {
    await settle()
    expect(onFormFound).not.toHaveBeenCalled()
    await render(FORM)
    input('id').className = 'changed'
    await settle()
    expect(onFormFound).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['class', (box: HTMLElement) => box.removeAttribute('class')],
    ['style', (box: HTMLElement) => box.removeAttribute('style')],
    ['hidden', (box: HTMLElement) => box.removeAttribute('hidden')]
  ])('%s 속성이 바뀌어 나타난 칸을 알린다', async (name, show) => {
    const attribute = { class: 'class="off"', style: 'style="display:none"', hidden: 'hidden' }[name]
    await render(`<style>.off { display: none }</style><div id="box" ${attribute}>${FORM}</div>`)
    expect(onFormFound).not.toHaveBeenCalled()
    show(document.getElementById('box')!)
    await settle()
    expect(onFormFound).toHaveBeenCalledTimes(1)
  })

  test.each(['change', 'click', 'load'])('DOM이 그대로여도 %s 뒤에 다시 찾는다', async (event) => {
    await render(`<style>form { display: none }</style>${FORM}`)
    expect(onFormFound).not.toHaveBeenCalled()
    document.styleSheets[0].deleteRule(0)
    await settle()
    expect(onFormFound).not.toHaveBeenCalled()
    document.body.dispatchEvent(new Event(event))
    await settle()
    expect(onFormFound).toHaveBeenCalledTimes(1)
  })

  test('새 비밀번호 칸은 알리지도, 채우지도, 저장을 묻지도 않는다', async () => {
    await render(FORM.replace('type="password"', 'type="password" autocomplete="new-password"'))
    expect(onFormFound).not.toHaveBeenCalled()
    fill({ overwrite: true })
    expect(values()).toEqual(['', ''])
    type('id', 'newbie')
    type('pw', 'first-pw')
    input('pw').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(onSubmitted).not.toHaveBeenCalled()
    input('pw').autocomplete = 'current-password'
    await settle()
    expect(onFormFound).toHaveBeenCalledTimes(1)
  })

  test('문서를 받는 중에는 알리지 않는다. 비밀번호 칸이 더 올 수 있다', async () => {
    const readyState = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading')
    await render(FORM)
    expect(onFormFound).not.toHaveBeenCalled()
    readyState.mockRestore()
    document.dispatchEvent(new Event('DOMContentLoaded'))
    await settle()
    expect(onFormFound).toHaveBeenCalledTimes(1)
  })

  test('주소가 같은 이동 뒤에도 다시 알린다', async () => {
    await render(FORM)
    history.replaceState(null, '', location.href)
    navigation.dispatchEvent(new Event('currententrychange'))
    await settle()
    expect(onFormFound).toHaveBeenCalledTimes(2)
  })

  test('뒤로 가기로 되살아난 화면은 다시 알린다', async () => {
    await render(FORM)
    window.dispatchEvent(new Event('pageshow'))
    await settle()
    expect(onFormFound).toHaveBeenCalledTimes(1)
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    await settle()
    expect(onFormFound).toHaveBeenCalledTimes(2)
  })

  test('같은 양식이라도 주소가 바뀌면 다시 알린다', async () => {
    await render(FORM)
    history.pushState(null, '', '#/login')
    document.body.append(document.createElement('p'))
    await settle()
    expect(onFormFound).toHaveBeenCalledTimes(2)
  })
})

describe('양식이 사라짐', () => {
  test('알린 양식이 사라지면 한 번만 알리고, 다시 나타나면 다시 알린다', async () => {
    await settle()
    expect(onFormGone).not.toHaveBeenCalled()
    await render(FORM)
    await render('<p>본문</p>')
    await render('<p>다른 본문</p>')
    expect(onFormGone).toHaveBeenCalledTimes(1)
    await render(FORM)
    expect(onFormFound).toHaveBeenCalledTimes(2)
  })

  test('주소가 같은 이동 뒤에 양식이 없으면 알린다', async () => {
    await render(FORM)
    navigation.dispatchEvent(new Event('currententrychange'))
    document.body.innerHTML = ''
    await settle()
    expect(onFormGone).toHaveBeenCalledTimes(1)
  })
})

describe('채우기', () => {
  test('빈 칸을 채우고 제출하지 않는다', async () => {
    await render(FORM)
    fill()
    expect(values()).toEqual(['user01', 'saved-pw'])
    await settle()
    expect(onSubmitted).not.toHaveBeenCalled()
  })

  test('main이 판정한 주소와 다른 화면이면 채우지 않는다', async () => {
    await render(FORM)
    fill({ url: new URL('/other/login', location.href).href, overwrite: true })
    fill({ url: 'https://other.example.com/login', overwrite: true })
    fill({ url: 'not a url', overwrite: true })
    expect(values()).toEqual(['', ''])
  })

  test('아이디를 채우는 동안 다른 사이트의 주소가 되면 비밀번호를 넣지 않는다', async () => {
    await render(FORM)
    input('id').addEventListener('input', () => history.pushState(null, '', '/bbb/login'))
    fill({ overwrite: true })
    expect(values()).toEqual(['user01', ''])
  })

  test('채울 때마다 입력칸을 새로 만드는 화면은 한 번만 자동으로 채운다', async () => {
    const redraw = vi.fn(() => {
      document.body.innerHTML = FORM
    })
    document.body.addEventListener('change', redraw)
    onFormFound.mockImplementation(() => fill())
    await render(FORM)
    for (let i = 0; i < 5; i += 1) await settle()
    document.body.removeEventListener('change', redraw)
    // 아이디와 비밀번호를 한 번씩 채웠다.
    expect(redraw).toHaveBeenCalledTimes(2)
    // 주소의 검색 조건만 바뀐 것은 화면을 떠난 것이 아니다.
    history.replaceState(null, '', '?again')
    await render(FORM)
    expect(values()).toEqual(['', ''])
  })

  test('비밀번호가 들어 있으면 자동으로 덮어쓰지 않고, 직접 고르면 덮어쓴다', async () => {
    await render(FORM)
    input('pw').value = 'typed'
    fill()
    expect(values()).toEqual(['', 'typed'])
    fill({ overwrite: true })
    expect(values()).toEqual(['user01', 'saved-pw'])
  })

  test('다른 아이디가 들어 있으면 자동으로 채우지 않는다', async () => {
    await render(FORM)
    input('id').value = 'someone'
    fill()
    expect(values()).toEqual(['someone', ''])
  })

  test('채운 값을 사용자가 지우면 같은 화면에서 다시 채우지 않는다', async () => {
    await render(FORM)
    fill()
    type('id', '')
    type('pw', '')
    fill()
    expect(values()).toEqual(['', ''])
    // 화면이 입력칸을 새로 만들어도 마찬가지다.
    await render(FORM)
    fill()
    expect(values()).toEqual(['', ''])
  })

  test('다른 화면에 갔다가 로그인 화면으로 돌아오면 다시 채운다', async () => {
    await render(FORM)
    type('pw', 'x')
    history.pushState(null, '', '/main')
    await render('<p>본문</p>')
    history.pushState(null, '', '/login')
    await render(FORM)
    fill()
    expect(values()).toEqual(['user01', 'saved-pw'])
  })

  test('다시 찾기 전에 다른 화면을 거쳐 새 양식으로 돌아와도 다시 채운다', async () => {
    await render(FORM)
    type('pw', 'x')
    for (const hash of ['#/main', '#/login']) {
      history.pushState(null, '', hash)
      navigation.dispatchEvent(new Event('currententrychange'))
    }
    await render(FORM)
    fill()
    expect(values()).toEqual(['user01', 'saved-pw'])
  })

  test('지운 칸이 그대로면 주소가 바뀌어도 다시 채우지 않는다', async () => {
    await render(FORM)
    type('pw', '')
    history.pushState(null, '', '?step=2')
    navigation.dispatchEvent(new Event('currententrychange'))
    await settle()
    fill()
    expect(values()).toEqual(['', ''])
  })

  test('아이디 칸이 없으면 비밀번호만 채우고, 양식이 없으면 아무것도 하지 않는다', async () => {
    await render('<input id="pw" type="password">')
    fill()
    expect(input('pw').value).toBe('saved-pw')
    await render('<p>본문</p>')
    expect(() => fill({ overwrite: true })).not.toThrow()
  })
})

describe('제출 감지', () => {
  const typeBoth = (): void => {
    type('id', 'user01')
    type('pw', 'typed-pw')
  }
  const TYPED = { username: 'user01', password: 'typed-pw' }

  test('submit을 한 번만 알린다', async () => {
    await render(FORM)
    typeBoth()
    document.querySelector('button')!.click()
    expect(onSubmitted.mock.calls).toEqual([[TYPED]])
  })

  test('페이지가 submit을 막거나 값을 바꾸기 전의 값을 알린다', async () => {
    await render(FORM.replace('확인', '로그인'))
    typeBoth()
    document.querySelector('button')!.addEventListener('click', () => {
      input('pw').value = 'encrypted'
    })
    document.querySelector('button')!.click()
    expect(onSubmitted.mock.calls).toEqual([[TYPED]])
  })

  test('비밀번호 칸의 Enter를 알리고, 다른 키와 한글 조합 중의 Enter는 무시한다', async () => {
    await render('<input id="id"><input id="pw" type="password">')
    typeBoth()
    const press = (id: string, init: KeyboardEventInit): boolean =>
      input(id).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }))
    press('pw', { key: 'a' })
    press('id', { key: 'Enter' })
    press('pw', { key: 'Enter', isComposing: true })
    expect(onSubmitted).not.toHaveBeenCalled()
    press('pw', { key: 'Enter' })
    expect(onSubmitted.mock.calls).toEqual([[TYPED]])
  })

  test.each([
    '<a href="#" id="go">로그인</a>',
    '<button type="button" id="go"><span>LOGIN</span></button>',
    '<input type="button" id="go" value="로그인">',
    '<div role="button" id="go" aria-label="Sign in"></div>',
    '<a id="go"><img alt="로그인"></a>'
  ])('form이 없는 로그인 버튼 %s', async (button) => {
    await render(`<input id="id"><input id="pw" type="password">${button}`)
    typeBoth()
    const go = document.getElementById('go')!
    ;(go.firstElementChild as HTMLElement | null ?? go).click()
    expect(onSubmitted.mock.calls).toEqual([[TYPED]])
  })

  const enter = (): boolean =>
    input('pw').dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))

  test('페이지가 만든 클릭, Enter, 제출은 알리지 않는다', async () => {
    vi.mocked(isByUser).mockReturnValue(false)
    vi.mocked(isUserActive).mockReturnValue(false)
    await render(FORM.replace('확인', '로그인'))
    typeBoth()
    document.querySelector('button')!.click()
    enter()
    vi.mocked(isByUser).mockReturnValue(true)
    document.querySelector('form')!.requestSubmit()
    expect(onSubmitted).not.toHaveBeenCalled()
  })

  test('execCommand처럼 사용자 없이 생긴 입력은 직접 친 것으로 보지 않는다', async () => {
    vi.mocked(isUserActive).mockReturnValue(false)
    await render(FORM)
    typeBoth()
    document.querySelector('form')!.requestSubmit()
    expect(onSubmitted).not.toHaveBeenCalled()
  })

  test('사용자가 값을 쳤거나 방금 화면을 눌렀으면 스크립트로 제출해도 알린다', async () => {
    await render(FORM)
    typeBoth()
    // 버튼의 처리가 오래 걸려 사용자 활성 상태가 끝난 뒤에 제출하는 경우.
    vi.mocked(isUserActive).mockReturnValue(false)
    document.querySelector('form')!.requestSubmit()
    expect(onSubmitted.mock.calls).toEqual([[TYPED]])
    onSubmitted.mockClear()

    await vi.advanceTimersByTimeAsync(2000)
    history.pushState(null, '', '/other')
    await render('')
    await render(FORM)
    input('id').value = 'user01'
    input('pw').value = 'typed-pw'
    document.querySelector('form')!.requestSubmit()
    expect(onSubmitted).not.toHaveBeenCalled()
    vi.mocked(isUserActive).mockReturnValue(true)
    document.querySelector('form')!.requestSubmit()
    expect(onSubmitted.mock.calls).toEqual([[TYPED]])
  })

  test('로그인 버튼이 아니거나 값이 비어 있으면 알리지 않는다', async () => {
    await render(`${FORM}<button type="button" id="find">비밀번호 찾기</button><form id="other"></form>`)
    input('pw').value = 'typed-pw'
    document.querySelector('button')!.click()
    input('id').value = 'user01'
    document.getElementById('find')!.click()
    document.body.click()
    document.querySelector<HTMLFormElement>('#other')!.requestSubmit()
    expect(onSubmitted).not.toHaveBeenCalled()
  })

  test('비밀번호 칸이 2개인 화면의 제출은 알리지 않는다', async () => {
    await render(`<form><input id="id"><input id="pw" type="password">
      <input id="pw2" type="password"><button>로그인</button></form>`)
    typeBoth()
    input('pw2').value = 'typed-pw'
    document.querySelector('button')!.click()
    expect(onSubmitted).not.toHaveBeenCalled()
  })
})
