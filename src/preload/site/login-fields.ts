export interface LoginFields {
  readonly username: HTMLInputElement | null
  readonly password: HTMLInputElement
}

/** type을 적지 않았거나 모르는 값이면 type은 'text'다. */
const USERNAME_TYPES: ReadonlySet<string> = new Set(['text', 'email', 'tel'])

function isDisplayed(element: Element | null): boolean {
  if (!element) return true
  return getComputedStyle(element).display !== 'none' && isDisplayed(element.parentElement)
}

/** 사용자가 지금 입력할 수 있는 칸인지 본다. visibility는 상속되므로 자신만 보면 된다. */
function isUsable(input: HTMLInputElement): boolean {
  if (input.matches(':disabled')) return false
  return getComputedStyle(input).visibility === 'visible' && isDisplayed(input)
}

/** 새 비밀번호를 정하는 칸. 사용자 등록 화면에 지금 로그인한 사람의 계정을 넣지 않는다. */
function isNewPassword(input: HTMLInputElement): boolean {
  const tokens = (input.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/)
  return tokens.includes('new-password')
}

/** OTP, 문자 인증번호를 뜻하는 이름. rootPassword처럼 우연히 들어간 'otp'는 걸리지 않게 한다. */
const ONE_TIME_NAME =
  /sms|(^|[^a-z])otp|otp($|[^a-z]|code|no|num)|one[-_]?time|(auth[a-z]*|cert[a-z]*|confirm|verif[a-z]*|mfa)[-_]?(no|num|number|code)(?![a-z])/i
/** 새 비밀번호나 그 확인을 받는 칸의 이름. */
const NEW_PASSWORD_NAME = /new|confirm|chg|change|2$/i

/** 인증번호처럼 한 번만 쓰는 값의 칸. 비밀번호 모양이어도 로그인 비밀번호가 아니다. */
function isOneTimeCode(input: HTMLInputElement): boolean {
  if ((input.getAttribute('autocomplete') ?? '').toLowerCase().includes('one-time-code')) return true
  return [input.name, input.id].some((name) => ONE_TIME_NAME.test(name))
}

/**
 * 한 화면 로그인 양식을 찾는다. 비밀번호 칸이 2개 이상이거나 새 비밀번호를 정하는 칸이면
 * 가입이나 비밀번호 변경 화면이므로 null이다.
 * 아이디는 같은 form 안에서 비밀번호 바로 앞에 있는 칸이다.
 */
export function findLoginFields(root: Document): LoginFields | null {
  const inputs = [...root.querySelectorAll('input')]
  const shaped = inputs.filter((input) => input.type === 'password' && isUsable(input))
  const passwords = shaped.filter((input) => !isOneTimeCode(input))
  if (passwords.length !== 1) return null
  const [password] = passwords
  if (isNewPassword(password)) return null
  // 인증번호를 빼고 하나가 남아도, 새 비밀번호를 정하는 화면이면 채우지 않는다.
  const skippedCode = passwords.length < shaped.length
  if (skippedCode && [password.name, password.id].some((name) => NEW_PASSWORD_NAME.test(name))) {
    return null
  }
  const username = inputs
    .slice(0, inputs.indexOf(password))
    .findLast(
      (input) =>
        USERNAME_TYPES.has(input.type) &&
        input.form === password.form &&
        !isOneTimeCode(input) &&
        isUsable(input)
    )
  return { username: username ?? null, password }
}

export function fillField(el: HTMLInputElement, value: string): void {
  el.value = value
  for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }))
}
