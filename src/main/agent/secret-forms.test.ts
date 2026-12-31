import { describe, expect, it } from 'vitest'
import { maskSecrets } from './page-reader'
import { secretForms } from './secret-forms'

describe('secretForms', () => {
  it('바꿔 적은 비밀번호도 가린다', () => {
    const password = 'a"b<c>&d 1+2/3%'
    const forms = secretForms(password)
    const shown = [
      password,
      encodeURIComponent(password),
      new URLSearchParams({ p: password }).toString().slice(2),
      Buffer.from(password).toString('base64'),
      JSON.stringify(password).slice(1, -1),
      'a&quot;b&lt;c&gt;&amp;d 1+2/3%'
    ]
    for (const text of shown) expect(maskSecrets(`앞 ${text} 뒤`, forms)).toBe('앞 *** 뒤')
  })
})
