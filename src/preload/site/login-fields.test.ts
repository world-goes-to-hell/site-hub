// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fillField, findLoginFields } from './login-fields'

const PASSWORD = '<input id="pw" type="password">'

function render(html: string): void {
  document.head.innerHTML = ''
  document.body.innerHTML = html
}

const found = (): (string | null)[] | null => {
  const fields = findLoginFields(document)
  return fields && [fields.username?.id ?? null, fields.password.id]
}

beforeEach(() => render(''))

describe('findLoginFields', () => {
  test.each(['type="text"', 'type="email"', 'type="tel"', ''])(
    '비밀번호 앞의 input(%s)을 아이디로 고른다',
    (type) => {
      render(`<input id="far"><input id="id" ${type}><input type="checkbox">${PASSWORD}<input id="after">`)
      expect(found()).toEqual(['id', 'pw'])
    }
  )

  test('비밀번호 칸이 2개 이상이면 null', () => {
    render(`<input id="id">${PASSWORD}<input type="password">`)
    expect(findLoginFields(document)).toBeNull()
  })

  test.each(['new-password', 'New-Password', 'section-user new-password'])(
    '새 비밀번호를 정하는 칸(autocomplete="%s")이면 null',
    (value) => {
      render(`<input id="id"><input id="pw" type="password" autocomplete="${value}">`)
      expect(findLoginFields(document)).toBeNull()
    }
  )

  test('새 비밀번호 칸이 함께 있는 변경 화면도 null', () => {
    render(`<input id="id">${PASSWORD}<input type="password" autocomplete="new-password">`)
    expect(findLoginFields(document)).toBeNull()
  })

  test.each(['current-password', 'off', ''])('autocomplete="%s"인 로그인 칸은 찾는다', (value) => {
    render(`<input id="id"><input id="pw" type="password" autocomplete="${value}">`)
    expect(found()).toEqual(['id', 'pw'])
  })

  test.each([
    'name="usersms"',
    'name="otp"',
    'id="otpNo"',
    'name="certNo"',
    'name="auth_code"',
    'autocomplete="one-time-code"'
  ])('인증번호 칸(%s)은 비밀번호로 세지 않는다', (attribute) => {
    render(`<input id="id">${PASSWORD}<input type="password" ${attribute}>`)
    expect(found()).toEqual(['id', 'pw'])
  })

  test.each(['certificationNo', 'authenticationCode', 'mfaCode', 'confirm_no'])(
    '긴 이름의 인증번호 칸(%s)도 세지 않는다',
    (name) => {
      render(`<input id="id">${PASSWORD}<input type="password" name="${name}">`)
      expect(found()).toEqual(['id', 'pw'])
    }
  )

  test('authNormalPw 칸은 비밀번호다', () => {
    render('<input id="id"><input id="pw" type="password" name="authNormalPw">')
    expect(found()).toEqual(['id', 'pw'])
  })

  test.each(['newPw', 'pwConfirm', 'chgPwd', 'password2'])(
    '인증번호를 빼고 남은 칸이 새 비밀번호(%s)면 null',
    (name) => {
      render(`<input id="id"><input type="password" name="${name}"><input type="password" name="smsNo">`)
      expect(findLoginFields(document)).toBeNull()
    }
  )

  test('인증번호 칸은 아이디로도 고르지 않는다', () => {
    render(`<input id="id"><input id="code" name="otp">${PASSWORD}`)
    expect(found()).toEqual(['id', 'pw'])
  })

  test('인증번호만 받는 화면에는 비밀번호를 넣지 않는다', () => {
    render('<input id="id" readonly><input type="password" name="otp">')
    expect(findLoginFields(document)).toBeNull()
  })

  test.each(['rootPassword', 'authPassword'])('%s 칸은 비밀번호다', (name) => {
    render(`<input id="id"><input id="pw" type="password" name="${name}">`)
    expect(found()).toEqual(['id', 'pw'])
  })

  test('비밀번호 칸이 없으면 null', () => {
    render('<input id="id">')
    expect(findLoginFields(document)).toBeNull()
  })

  test.each([
    ['hidden 속성', 'hidden'],
    ['disabled', 'disabled'],
    ['display:none', 'style="display:none"'],
    ['visibility:hidden', 'style="visibility:hidden"']
  ])('%s 칸은 제외한다', (_name, attribute) => {
    render(`<input id="id"><input id="no" ${attribute}>${PASSWORD}<input type="password" ${attribute}>`)
    expect(found()).toEqual(['id', 'pw'])
  })

  test('type이 hidden인 칸은 아이디로 고르지 않는다', () => {
    render(`<input id="id"><input id="no" type="hidden">${PASSWORD}`)
    expect(found()).toEqual(['id', 'pw'])
  })

  test('숨긴 상자나 비활성 fieldset 안의 칸도 제외한다', () => {
    render(`<div style="display:none">${PASSWORD}</div>`)
    expect(findLoginFields(document)).toBeNull()
    render(`<div style="visibility:hidden">${PASSWORD}</div>`)
    expect(findLoginFields(document)).toBeNull()
    render(`<fieldset disabled>${PASSWORD}</fieldset>`)
    expect(findLoginFields(document)).toBeNull()
  })

  test('아이디 칸이 없으면 username: null', () => {
    render(PASSWORD)
    expect(found()).toEqual([null, 'pw'])
  })

  test('다른 form의 검색 칸을 아이디로 고르지 않는다', () => {
    render(`<form><input id="search"></form><form>${PASSWORD}</form>`)
    expect(found()).toEqual([null, 'pw'])
  })
})

describe('fillField', () => {
  test('input과 change를 bubbles로 발생시킨다', () => {
    render(PASSWORD)
    const input = document.querySelector('input')!
    const seen = vi.fn()
    for (const type of ['input', 'change']) {
      document.body.addEventListener(type, () => seen(type, input.value))
    }
    fillField(input, 'secret')
    expect(seen.mock.calls).toEqual([
      ['input', 'secret'],
      ['change', 'secret']
    ])
  })
})
