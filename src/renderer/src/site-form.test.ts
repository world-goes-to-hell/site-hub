import { describe, expect, test } from 'vitest'
import { testSite } from '../../shared/test-site'
import { emptyForm, formOf, toSiteInput, withScope, withUrl } from './site-form'

describe('구분 경로', () => {
  test('주소를 입력하면 자동으로 채운다', () => {
    const form = withUrl(withUrl(emptyForm(), 'https://a.kr/main/x'), 'https://a.kr/old/y')
    expect(form.scope).toBe('/old')
  })

  test('직접 고친 뒤에는 덮어쓰지 않는다', () => {
    const form = withScope(withUrl(emptyForm(), 'https://a.kr/main'), '/main/sub')
    expect(withUrl(form, 'https://a.kr/other').scope).toBe('/main/sub')
  })

  test('비우면 다시 자동으로 채운다', () => {
    const form = withScope(withScope(emptyForm(), '/x'), ' ')
    expect(withUrl(form, 'https://a.kr/other').scope).toBe('/other')
  })

  test('수정할 때는 저장된 값이 기본값과 다를 때만 직접 고친 것으로 본다', () => {
    const auto = formOf(testSite('a', 'https://a.kr/main'))
    const own = formOf(testSite('b', 'https://a.kr/main', { scope: '/' }))
    expect(withUrl(auto, 'https://a.kr/new').scope).toBe('/new')
    expect(withUrl(own, 'https://a.kr/new').scope).toBe('/')
  })
})

describe('toSiteInput', () => {
  const filled = { ...withUrl(emptyForm(), 'https://a.kr/main'), name: ' 메일 ' }

  test('검사를 통과한 값만 돌려준다', () => {
    expect(toSiteInput(filled)).toMatchObject({
      ok: true,
      value: { name: '메일', url: 'https://a.kr/main', scope: '/main', project: null }
    })
  })

  test('잘못된 주소는 이유를 돌려준다', () => {
    const result = toSiteInput({ ...filled, url: 'ftp://a.kr' })
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('https://') })
  })

  test('새 그룹은 이름이 있어야 한다', () => {
    expect(toSiteInput({ ...filled, creatingGroup: true, group: ' ' }).ok).toBe(false)
    expect(toSiteInput({ ...filled, creatingGroup: true, group: ' ATLAS ' })).toMatchObject({
      value: { project: 'ATLAS' }
    })
  })
})
