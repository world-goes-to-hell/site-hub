import { describe, expect, it } from 'vitest'
import type { BookmarkEntry } from '../../shared/types'
import { filterBookmarks, reportMessage, stillSelectable, toImportTarget } from './import-model'
import { emptyForm } from './site-form'

const entry = (name: string, url: string, folder: string): BookmarkEntry => ({
  name,
  url,
  folder,
  registered: null
})

const ITEMS = [
  entry('CRM', 'https://a.kr/crm', '북마크바 / 업무'),
  entry('웹메일', 'https://mail.kr/', '기타 북마크'),
  entry('Wiki', 'https://docs.kr/w', '북마크바 / 개발')
]

const names = (query: string): string[] => filterBookmarks(query, ITEMS).map((item) => item.name)

describe('filterBookmarks', () => {
  it('이름, 주소, 폴더의 일부로 대소문자 없이 찾는다', () => {
    expect(names('wiki')).toEqual(['Wiki'])
    expect(names('MAIL.KR')).toEqual(['웹메일'])
    expect(names(' 업무 ')).toEqual(['CRM'])
    expect(names('북마크바')).toEqual(['CRM', 'Wiki'])
    expect(names('없음')).toEqual([])
    expect(names('')).toEqual(['CRM', '웹메일', 'Wiki'])
  })
})

describe('toImportTarget', () => {
  it('고른 그룹과 환경을 돌려준다', () => {
    const form = { ...emptyForm(), group: ' ATLAS ', env: 'prod' as const }
    expect(toImportTarget(form)).toEqual({ ok: true, value: { project: 'ATLAS', env: 'prod' } })
    expect(toImportTarget(emptyForm())).toEqual({
      ok: true,
      value: { project: null, env: 'common' }
    })
  })

  it('새 그룹 이름이 비면 거부한다', () => {
    const form = { ...emptyForm(), creatingGroup: true }
    expect(toImportTarget(form)).toEqual({ ok: false, reason: '새 그룹 이름을 입력하세요.' })
  })
})

describe('가져온 결과', () => {
  it('실패한 항목과 이유를 줄마다 보여 준다', () => {
    const failed = [
      { name: '메일', reason: '이미 등록된 주소입니다.' },
      { name: 'CRM', reason: '사이트 파일을 저장하지 못했습니다.' }
    ]
    expect(reportMessage({ imported: 1, failed })).toBe(
      '1개를 등록했고 2개는 등록하지 못했습니다.\n' +
        '메일: 이미 등록된 주소입니다.\n' +
        'CRM: 사이트 파일을 저장하지 못했습니다.'
    )
  })

  it('등록된 항목은 선택에서 뺀다', () => {
    const items = [ITEMS[0], { ...ITEMS[1], registered: 'dev' as const }]
    const left = stillSelectable(new Set([ITEMS[0].url, ITEMS[1].url]), items)
    expect([...left]).toEqual([ITEMS[0].url])
  })

  it('목록에서 사라진 항목도 선택에서 뺀다', () => {
    const selected = new Set([ITEMS[0].url, 'https://gone.kr/'])
    expect([...stillSelectable(selected, [ITEMS[0]])]).toEqual([ITEMS[0].url])
  })
})
