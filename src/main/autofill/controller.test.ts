import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Credential } from '../../shared/ipc-site'
import { testSite } from '../../shared/test-site'
import type { AccountSummary, Result, Site } from '../../shared/types'
import type { AccountInput } from '../store/account-store'
import {
  createAutofillController,
  type AutofillController,
  type SiteFrame,
  type SiteTab
} from './controller'

const LOGIN = 'https://dev.example.com/main/login'
const A = testSite('a', 'https://dev.example.com/main')
const MAIN = 'https://dev.example.com/main/home'
const B = testSite('b', 'https://dev.example.com/old')
const CRED: Credential = { username: 'user01', password: 'typed-pw' }

type Mutable<T> = { -readonly [K in keyof T]: T[K] }
type FakeFrame = Mutable<SiteFrame> & { send: ReturnType<typeof vi.fn<SiteFrame['send']>> }
type FakeContents = { mainFrame: FakeFrame; isDestroyed(): boolean }

function fakeFrame(url: string): FakeFrame {
  const send = vi.fn<SiteFrame['send']>()
  const { origin } = new URL(url)
  return { url, origin, parent: null, detached: false, isDestroyed: () => false, send }
}

/** parent 안에 들어 있는 frame. */
const innerFrame = (parent: FakeFrame, url: string): FakeFrame => ({ ...fakeFrame(url), parent })

function fakeTab(id: string, siteId: string | null, url: string = LOGIN) {
  const contents: FakeContents = { mainFrame: fakeFrame(url), isDestroyed: () => false }
  return { id, siteId, contents }
}

const account = (id: string, siteId = 'a'): AccountSummary => ({
  id,
  siteId,
  label: `이름 ${id}`,
  username: `user-${id}`
})

const reveal = vi.fn<(id: string) => Promise<Result<Credential>>>()
const compare = vi.fn<() => Promise<'new' | 'changed' | 'same'>>()
const save = vi.fn<(input: AccountInput) => Promise<Result<AccountSummary>>>()
const onChange = vi.fn()
const onNotice = vi.fn<(notice: string) => void>()

let sites: Site[]
let accounts: AccountSummary[]
let tabs: SiteTab[]
let active: SiteTab | null
let autofill: AutofillController

beforeEach(() => {
  vi.resetAllMocks()
  sites = [A, B]
  accounts = [account('1')]
  reveal.mockImplementation(async (id) => ({
    ok: true,
    value: { username: `user-${id}`, password: `pw-${id}` }
  }))
  compare.mockResolvedValue('new')
  save.mockResolvedValue({ ok: true, value: account('9') })
  autofill = createAutofillController({
    sites: () => sites,
    accounts: {
      list: (siteId) => accounts.filter((a) => a.siteId === siteId),
      siteIds: () => accounts.map(({ siteId }) => siteId),
      reveal,
      compare,
      save
    },
    tabOf: (contents) => tabs.find((tab) => tab.contents === contents) ?? null,
    activeTab: () => active,
    onChange,
    onNotice
  })
})

function open(tab: ReturnType<typeof fakeTab>): ReturnType<typeof fakeTab> {
  tabs = [tab]
  active = tab
  return tab
}

const found = ({ contents }: { contents: FakeContents }): Promise<void> =>
  autofill.onFormFound(contents, contents.mainFrame)
const submit = ({ contents }: { contents: FakeContents }, cred: unknown = CRED): Promise<void> =>
  autofill.onSubmitted(contents, contents.mainFrame, cred)

/** 화면에 보이는 제안에 답한다. 없으면 없는 번호로 답한다. */
const answer = (save: boolean): Promise<Result<null>> =>
  autofill.answerSavePrompt(autofill.savePrompt()?.id ?? 'none', save)

/** 끝나는 때를 시험이 정하는 요청. */
function hold<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const REVEALED: Result<Credential> = { ok: true, value: { username: 'user-1', password: 'pw-1' } }

describe('자동 입력', () => {
  test('계정 1개면 site:fill 전송', async () => {
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    expect(tab.contents.mainFrame.send.mock.calls).toEqual([
      ['site:fill', { username: 'user-1', password: 'pw-1' }, { url: LOGIN, overwrite: false }]
    ])
    expect(autofill.accountChoice()).toBeNull()
  })

  test('2개 이상이면 전송하지 않고 accountChoice를 채움', async () => {
    accounts = [account('1'), account('2'), account('3', 'b')]
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    expect(reveal).not.toHaveBeenCalled()
    expect(tab.contents.mainFrame.send).not.toHaveBeenCalled()
    expect(autofill.accountChoice()).toEqual({ siteId: 'a', accounts: [account('1'), account('2')] })
    expect(onChange).toHaveBeenCalled()
  })

  test.each([
    ['다른 등록 항목의 경로', 'https://dev.example.com/old/user/signin.do'],
    ['다른 origin', 'https://dev.example.com:3000/main/login'],
    ['웹 주소가 아님', 'about:blank']
  ])('canAutofill이 false면 reveal을 부르지 않는다: %s', async (_name, url) => {
    await found(open(fakeTab('t', 'a', url)))
    expect(reveal).not.toHaveBeenCalled()
  })

  test('화면의 프로세스가 끝나 주소를 읽을 수 없어도 오류를 내지 않는다', async () => {
    accounts = [account('1'), account('2')]
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    await submit(tab)
    const id = autofill.savePrompt()!.id
    const gone = (): never => {
      throw new Error('Render frame was disposed')
    }
    Object.defineProperty(tab.contents.mainFrame, 'url', { get: gone })
    expect(autofill.accountChoice()).toBeNull()
    expect(await autofill.fill('1')).toMatchObject({ ok: false })
    expect(await autofill.answerSavePrompt(id, false)).toMatchObject({ ok: true })
  })

  test('임시 탭과 모르는 화면은 무시한다', async () => {
    await found(open(fakeTab('t', null)))
    await found(fakeTab('unknown', 'a'))
    expect(reveal).not.toHaveBeenCalled()
  })

  test('main frame이 아닌 frame의 메시지는 무시', async () => {
    const { contents } = open(fakeTab('t', 'a'))
    await autofill.onFormFound(contents, fakeFrame(LOGIN))
    await autofill.onFormFound(contents, null)
    await autofill.onSubmitted(contents, fakeFrame(LOGIN), CRED)
    expect(reveal).not.toHaveBeenCalled()
    expect(compare).not.toHaveBeenCalled()
  })

  test('복호화하지 못하면 이유를 알린다', async () => {
    reveal.mockResolvedValue({ ok: false, reason: '읽지 못했습니다.' })
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    expect(onNotice).toHaveBeenCalledWith('읽지 못했습니다.')
    expect(tab.contents.mainFrame.send).not.toHaveBeenCalled()
  })
})

describe('복호화하는 동안 바뀐 화면', () => {
  type Tab = ReturnType<typeof fakeTab>
  const changes: [string, (tab: Tab) => void][] = [
    ['다른 사이트 주소로 이동', (tab) => (tab.contents.mainFrame.url = B.url)],
    ['같은 사이트의 다른 화면으로 이동', (tab) => autofill.onNavigated(tab.id, MAIN, false)],
    ['frame 교체', (tab) => (tab.contents.mainFrame = fakeFrame(LOGIN))],
    ['frame 분리', (tab) => (tab.contents.mainFrame.detached = true)],
    ['frame 파괴', (tab) => (tab.contents.mainFrame.isDestroyed = () => true)],
    ['화면 파괴', (tab) => (tab.contents.isDestroyed = () => true)],
    ['탭 닫힘', () => (tabs = [])],
    ['사이트 삭제', () => (sites = [B])],
    ['계정 삭제', () => (accounts = [])]
  ]
  test.each(changes)('%s이면 전송하지 않는다', async (_name, change) => {
    const pending = hold<Result<Credential>>()
    reveal.mockReturnValue(pending.promise)
    const tab = open(fakeTab('t', 'a'))
    const frame = tab.contents.mainFrame
    const done = found(tab)
    change(tab)
    pending.resolve(REVEALED)
    await done
    expect(frame.send).not.toHaveBeenCalled()
    expect(tab.contents.mainFrame.send).not.toHaveBeenCalled()
    expect(onNotice).not.toHaveBeenCalled()
  })
})

test('복호화하는 동안 주소가 같은 이동이 있어도 채운다', async () => {
  const pending = hold<Result<Credential>>()
  reveal.mockReturnValue(pending.promise)
  const tab = open(fakeTab('t', 'a'))
  const done = found(tab)
  autofill.onNavigated('t', LOGIN, true)
  pending.resolve(REVEALED)
  await done
  expect(tab.contents.mainFrame.send).toHaveBeenCalledTimes(1)
})

describe('fill', () => {
  test('고른 계정을 덮어쓰기로 보낸다', async () => {
    accounts = [account('1'), account('2')]
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    expect(await autofill.fill('2')).toEqual({ ok: true, value: null })
    expect(tab.contents.mainFrame.send.mock.calls).toEqual([
      ['site:fill', { username: 'user-2', password: 'pw-2' }, { url: LOGIN, overwrite: true }]
    ])
  })

  test('다른 사이트의 계정 id면 거부한다', async () => {
    accounts = [account('1'), account('3', 'b')]
    await found(open(fakeTab('t', 'a')))
    reveal.mockClear()
    expect(await autofill.fill('3')).toMatchObject({ ok: false })
    expect(reveal).not.toHaveBeenCalled()
  })

  test('그 사이 로그인 화면을 벗어났으면 전송하지 않는다', async () => {
    accounts = [account('1'), account('2')]
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    tab.contents.mainFrame.url = B.url
    expect(await autofill.fill('1')).toMatchObject({ ok: false })
    tab.contents.mainFrame.url = 'https://dev.example.com/main/home'
    autofill.onNavigated('t', MAIN, false)
    expect(await autofill.fill('1')).toMatchObject({ ok: false })
    expect(reveal).not.toHaveBeenCalled()
  })

  test('홈이나 임시 탭에서는 거부한다', async () => {
    open(fakeTab('t', null))
    expect(await autofill.fill('1')).toMatchObject({ ok: false })
    active = null
    expect(await autofill.fill('1')).toMatchObject({ ok: false })
  })

  test('전송이 실패하면 이유를 돌려준다', async () => {
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    tab.contents.mainFrame.send.mockImplementation(() => {
      throw new Error('Render frame was disposed')
    })
    expect(await autofill.fill('1')).toMatchObject({ ok: false })
  })
})

describe('accountChoice', () => {
  beforeEach(() => {
    accounts = [account('1'), account('2')]
  })

  test('다른 화면으로 이동하면 사라진다', async () => {
    await found(open(fakeTab('t', 'a')))
    autofill.onNavigated('t', MAIN, false)
    expect(autofill.accountChoice()).toBeNull()
  })

  test('문서와 주소가 그대로인 이동에는 남고, 새로고침이면 사라진다', async () => {
    await found(open(fakeTab('t', 'a')))
    autofill.onNavigated('t', LOGIN, true)
    expect(autofill.accountChoice()).not.toBeNull()
    autofill.onNavigated('t', LOGIN, false)
    expect(autofill.accountChoice()).toBeNull()
  })

  test('보고 있는 탭의 것만 보여 준다', async () => {
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    active = null
    expect(autofill.accountChoice()).toBeNull()
    active = fakeTab('u', 'b')
    expect(autofill.accountChoice()).toBeNull()
    active = tab
    expect(autofill.accountChoice()).not.toBeNull()
  })

  test('닫으면 같은 화면에서는 다시 나오지 않고, 이동한 뒤에는 나온다', async () => {
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    autofill.dismissAccountChoice()
    await found(tab)
    expect(autofill.accountChoice()).toBeNull()
    autofill.onNavigated('t', MAIN, false)
    await found(tab)
    expect(autofill.accountChoice()).not.toBeNull()
  })
})

describe('저장 제안', () => {
  test('same이면 savePrompt 없음', async () => {
    compare.mockResolvedValue('same')
    await submit(open(fakeTab('t', 'a')))
    expect(compare).toHaveBeenCalledWith('a', 'user01', 'typed-pw')
    expect(autofill.savePrompt()).toBeNull()
  })

  test.each(['new', 'changed'] as const)('%s면 비밀번호 없이 savePrompt 있음', async (kind) => {
    compare.mockResolvedValue(kind)
    await submit(open(fakeTab('t', 'a')))
    expect(autofill.savePrompt()).toEqual({
      id: expect.any(String),
      siteId: 'a',
      username: 'user01',
      kind
    })
  })

  test('제출한 주소가 다른 사이트의 것이거나 임시 탭이면 제안하지 않는다', async () => {
    await submit(open(fakeTab('t', 'a', B.url)))
    await submit(open(fakeTab('t', null)))
    expect(compare).not.toHaveBeenCalled()
  })

  test.each([
    ['값 없음', null],
    ['글자', 'user01'],
    ['아이디가 글자가 아님', { username: { trim: 1 }, password: 'x' }],
    ['비밀번호가 글자가 아님', { username: 'u', password: ['x'] }],
    ['빈 아이디', { username: '  ', password: 'x' }],
    ['빈 비밀번호', { username: 'u', password: '' }],
    ['너무 긴 아이디', { username: 'u'.repeat(257), password: 'x' }],
    ['너무 긴 비밀번호', { username: 'u', password: 'x'.repeat(1025) }]
  ])('형식이 다른 값은 버린다: %s', async (_name, cred) => {
    await submit(open(fakeTab('t', 'a')), cred)
    expect(compare).not.toHaveBeenCalled()
    expect(autofill.savePrompt()).toBeNull()
  })

  test('answerSavePrompt(false)는 대기 값을 버린다', async () => {
    await submit(open(fakeTab('t', 'a')))
    expect(await answer(false)).toMatchObject({ ok: true })
    expect(autofill.savePrompt()).toBeNull()
    expect(await answer(true)).toMatchObject({ ok: false })
    expect(save).not.toHaveBeenCalled()
  })

  test('새 계정은 아이디를 표시 이름으로 저장한다', async () => {
    await submit(open(fakeTab('t', 'a')))
    expect(await answer(true)).toMatchObject({ ok: true })
    expect(save.mock.calls).toEqual([
      [{ siteId: 'a', label: 'user01', username: 'user01', password: 'typed-pw' }]
    ])
    expect(autofill.savePrompt()).toBeNull()
  })

  test('changed는 같은 사이트와 아이디의 계정을 고친다', async () => {
    const mine = { id: '7', siteId: 'a', label: '일반 사용자', username: 'user01' }
    accounts = [{ ...mine, id: '6', siteId: 'b' }, account('1'), mine]
    compare.mockResolvedValue('changed')
    await submit(open(fakeTab('t', 'a')), { ...CRED, username: ' user01 ' })
    await answer(true)
    expect(save.mock.calls).toEqual([[{ ...mine, password: 'typed-pw' }]])
  })

  test('저장에 실패하면 이유를 돌려준다', async () => {
    save.mockResolvedValue({ ok: false, reason: '암호화를 쓸 수 없습니다.' })
    await submit(open(fakeTab('t', 'a')))
    expect(await answer(true)).toEqual({
      ok: false,
      reason: '암호화를 쓸 수 없습니다.'
    })
  })

  test('로그인 뒤 다른 화면으로 이동해도 남고, 다른 탭에서는 보이지 않는다', async () => {
    const tab = open(fakeTab('t', 'a'))
    await submit(tab)
    tab.contents.mainFrame = fakeFrame('https://other.example.com/')
    autofill.onNavigated('t', MAIN, false)
    autofill.sync()
    expect(autofill.savePrompt()).not.toBeNull()
    active = fakeTab('u', 'b')
    expect(autofill.savePrompt()).toBeNull()
    expect(await answer(true)).toMatchObject({ ok: false })
    active = tab
    expect(autofill.savePrompt()).not.toBeNull()
  })

  const drops: [string, () => void][] = [
    ['사이트 삭제', () => (sites = [B])],
    ['origin 변경', () => (sites = [{ ...A, url: 'https://new.example.com/main' }, B])],
    ['탭 닫힘', () => (tabs = [])]
  ]
  test.each(drops)('%s이면 대기 값을 버리고 되돌아와도 살아나지 않는다', async (_name, change) => {
    const before = open(fakeTab('t', 'a'))
    await submit(before)
    change()
    autofill.sync()
    expect(autofill.savePrompt()).toBeNull()
    sites = [A, B]
    tabs = [before]
    expect(await answer(true)).toMatchObject({ ok: false })
    expect(save).not.toHaveBeenCalled()
  })

  test.each(drops)('sync를 부르기 전이라도 %s이면 저장하지 않는다', async (_name, change) => {
    await submit(open(fakeTab('t', 'a')))
    change()
    expect(await answer(true)).toMatchObject({ ok: false })
    expect(save).not.toHaveBeenCalled()
  })

  test.each(drops)('비교하는 동안 %s이면 제안하지 않는다', async (_name, change) => {
    const pending = hold<'new'>()
    compare.mockReturnValue(pending.promise)
    const done = submit(open(fakeTab('t', 'a')))
    change()
    pending.resolve('new')
    await done
    sites = [A, B]
    expect(autofill.savePrompt()).toBeNull()
  })

  test('새로 제출하면 앞의 값은 버린다', async () => {
    const tab = open(fakeTab('t', 'a'))
    await submit(tab)
    const slow = hold<'new'>()
    compare.mockReturnValueOnce(slow.promise)
    const second = submit(tab, { username: 'user02', password: 'b' })
    expect(autofill.savePrompt()).toBeNull()
    await submit(tab, { username: 'user03', password: 'c' })
    slow.resolve('new')
    await second
    expect(autofill.savePrompt()).toMatchObject({ username: 'user03' })
  })

  test('사용자가 본 제안이 아니면 저장하지 않고, 새 제안은 남긴다', async () => {
    const tab = open(fakeTab('t', 'a'))
    await submit(tab, { username: 'shown', password: 'a' })
    const seen = autofill.savePrompt()!.id
    await submit(tab, { username: 'swapped', password: 'b' })
    expect(await autofill.answerSavePrompt(seen, true)).toMatchObject({ ok: false })
    expect(await autofill.answerSavePrompt(seen, false)).toMatchObject({ ok: true })
    expect(save).not.toHaveBeenCalled()
    expect(autofill.savePrompt()).toMatchObject({ username: 'swapped' })
  })

  test('다른 탭에서 제출해도 앞 탭의 제안이 남는다', async () => {
    const a = open(fakeTab('t', 'a'))
    const b = fakeTab('u', 'b', B.url)
    tabs = [a, b]
    await submit(a)
    await submit(b, { username: 'user02', password: 'b' })
    expect(autofill.savePrompt()).toMatchObject({ siteId: 'a', username: 'user01' })
    active = b
    expect(autofill.savePrompt()).toMatchObject({ siteId: 'b', username: 'user02' })
    await answer(false)
    active = a
    expect(autofill.savePrompt()).toMatchObject({ siteId: 'a' })
  })

  test('거절한 값은 같은 화면에서 다시 묻지 않는다', async () => {
    const tab = open(fakeTab('t', 'a'))
    await submit(tab)
    await answer(false)
    // 로그인에 실패해 같은 화면으로 돌아온 경우.
    autofill.onNavigated('t', `${LOGIN}?error=1`, false)
    await submit(tab)
    expect(autofill.savePrompt()).toBeNull()
    await submit(tab, { ...CRED, password: 'another' })
    expect(autofill.savePrompt()).not.toBeNull()
    await answer(false)
    await submit(tab)
    expect(autofill.savePrompt()).toBeNull()
    autofill.onNavigated('t', MAIN, false)
    await submit(tab)
    expect(autofill.savePrompt()).not.toBeNull()
  })
})

describe('계정을 손으로 고친 뒤', () => {
  test('그 아이디의 저장 제안만 버린다', async () => {
    const tab = open(fakeTab('t', 'a'))
    await submit(tab)
    autofill.forgetPrompts('b', ['user01'])
    autofill.forgetPrompts('a', ['other'])
    expect(autofill.savePrompt()).not.toBeNull()
    onChange.mockClear()
    autofill.forgetPrompts('a', ['user01'])
    expect(autofill.savePrompt()).toBeNull()
    expect(onChange).toHaveBeenCalled()
  })

  test('바꿀지 묻는 제안에는 저장한 표시 이름이 있고, 새 계정에는 없다', async () => {
    accounts = [{ ...account('1'), label: '일반 사용자', username: 'user01' }]
    compare.mockResolvedValue('changed')
    await submit(open(fakeTab('t', 'a')))
    expect(autofill.savePrompt()).toMatchObject({ username: 'user01', label: '일반 사용자' })
    accounts = []
    expect(autofill.savePrompt()).not.toHaveProperty('label')
  })
})

describe('로그인 입력칸이 사라진 화면', () => {
  test('계정 고르기를 거두고, 고른 계정을 채우지 않는다', async () => {
    accounts = [account('1'), account('2')]
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    onChange.mockClear()
    autofill.onFormGone(tab.contents, tab.contents.mainFrame)
    expect(onChange).toHaveBeenCalled()
    expect(autofill.accountChoice()).toBeNull()
    expect(await autofill.fill('1')).toMatchObject({ ok: false })
    expect(tab.contents.mainFrame.send).not.toHaveBeenCalled()
  })

  test('다른 frame이나 모르는 화면이 알리면 무시한다', async () => {
    accounts = [account('1'), account('2')]
    const tab = open(fakeTab('t', 'a'))
    await found(tab)
    autofill.onFormGone(tab.contents, fakeFrame(LOGIN))
    autofill.onFormGone(tab.contents, null)
    autofill.onFormGone(fakeTab('u', 'a').contents, tab.contents.mainFrame)
    expect(autofill.accountChoice()).not.toBeNull()
  })
})

describe('팝업', () => {
  type Tab = ReturnType<typeof fakeTab>
  /** 화면은 로그인 화면이 아닌 탭과, 그 탭이 띄운 로그인 팝업. */
  function openPopup(siteId: string | null = 'a', url = LOGIN): { tab: Tab; popup: Tab } {
    const tab = open(fakeTab('t', siteId, MAIN))
    const popup = { ...fakeTab('pop', siteId, url), parent: tab }
    tabs = [tab, popup]
    return { tab, popup }
  }

  test('팝업 자신의 주소로 판정해 채운다', async () => {
    const { tab, popup } = openPopup()
    await found(popup)
    expect(popup.contents.mainFrame.send.mock.calls).toEqual([
      ['site:fill', { username: 'user-1', password: 'pw-1' }, { url: LOGIN, overwrite: false }]
    ])
    expect(tab.contents.mainFrame.send).not.toHaveBeenCalled()
  })

  test.each([
    ['다른 사이트의 주소', 'a', B.url],
    ['빈 화면', 'a', 'about:blank'],
    ['blob 화면', 'a', 'blob:https://dev.example.com/0f0e'],
    ['임시 탭의 팝업', null, LOGIN]
  ])('%s에는 채우지도 묻지도 않는다', async (_name, siteId, url) => {
    const { popup } = openPopup(siteId, url)
    await found(popup)
    await submit(popup)
    expect(reveal).not.toHaveBeenCalled()
    expect(compare).not.toHaveBeenCalled()
  })

  test('계정이 여러 개면 채우지 않고 띠도 보이지 않는다', async () => {
    accounts = [account('1'), account('2')]
    const { popup } = openPopup()
    await found(popup)
    expect(reveal).not.toHaveBeenCalled()
    expect(autofill.accountChoice()).toBeNull()
    expect(await autofill.fill('1')).toMatchObject({ ok: false })
    expect(popup.contents.mainFrame.send).not.toHaveBeenCalled()
  })

  const leaves: [string, (popup: Tab) => void][] = [
    ['팝업이 이동', () => autofill.onNavigated('pop', MAIN, false)],
    ['팝업이 닫힘', () => (tabs = tabs.slice(0, 1))]
  ]
  test.each(leaves)('복호화하는 동안 %s하면 전송하지 않는다', async (_name, leave) => {
    const pending = hold<Result<Credential>>()
    reveal.mockReturnValue(pending.promise)
    const { popup } = openPopup()
    const done = found(popup)
    leave(popup)
    pending.resolve(REVEALED)
    await done
    expect(popup.contents.mainFrame.send).not.toHaveBeenCalled()
  })

  test('탭이 이동해도 팝업에는 그대로 채운다', async () => {
    const pending = hold<Result<Credential>>()
    reveal.mockReturnValue(pending.promise)
    const { popup } = openPopup()
    const done = found(popup)
    autofill.onNavigated('t', `${MAIN}/2`, false)
    pending.resolve(REVEALED)
    await done
    expect(popup.contents.mainFrame.send).toHaveBeenCalledTimes(1)
  })

  test('비교하는 동안 팝업이 닫혀도 저장 제안은 띄운 탭에 남는다', async () => {
    const pending = hold<'new'>()
    compare.mockReturnValue(pending.promise)
    const { tab, popup } = openPopup()
    const done = submit(popup)
    tabs = [tab]
    popup.contents.isDestroyed = () => true
    autofill.sync()
    pending.resolve('new')
    await done
    autofill.sync()
    expect(autofill.savePrompt()).toMatchObject({ siteId: 'a', username: 'user01' })
    active = fakeTab('u', 'b')
    expect(autofill.savePrompt()).toBeNull()
    active = tab
    expect(await answer(true)).toMatchObject({ ok: true })
    expect(save).toHaveBeenCalledTimes(1)
  })

  test('띄운 탭이 닫히거나 사이트가 지워지면 제안을 버린다', async () => {
    for (const change of [() => (tabs = []), () => (sites = [B])]) {
      sites = [A, B]
      const { popup } = openPopup()
      await submit(popup)
      expect(autofill.savePrompt()).not.toBeNull()
      change()
      autofill.sync()
      expect(autofill.savePrompt()).toBeNull()
    }
  })

  test('거절한 값은 팝업의 같은 화면에서 다시 묻지 않는다', async () => {
    const { popup } = openPopup()
    await submit(popup)
    await answer(false)
    await submit(popup)
    expect(autofill.savePrompt()).toBeNull()
    autofill.onNavigated('pop', MAIN, false)
    await submit(popup)
    expect(autofill.savePrompt()).not.toBeNull()
  })
})

describe('주소줄로 연 등록하지 않은 사이트', () => {
  const LOGIN_NET = 'https://login.example.net/signin'
  const NET = 'web:https://login.example.net'

  test('로그인한 주소의 origin에 저장한다', async () => {
    const tab = open(fakeTab('t', null, LOGIN_NET))
    await submit(tab)
    expect(autofill.savePrompt()).toMatchObject({ siteId: NET, username: 'user01', kind: 'new' })
    tab.contents.mainFrame = fakeFrame('https://www.example.net/')
    expect(await answer(true)).toMatchObject({ ok: true })
    expect(save).toHaveBeenCalledWith({ siteId: NET, label: 'user01', ...CRED })
  })

  test('저장한 origin의 화면에만 채운다', async () => {
    accounts = [account('1', NET), account('2')]
    const tab = open(fakeTab('t', null, LOGIN_NET))
    await found(tab)
    expect(tab.contents.mainFrame.send).toHaveBeenCalledOnce()
    for (const url of ['https://other.example.net/signin', 'http://login.example.net/signin', LOGIN]) {
      const other = open(fakeTab('t', null, url))
      await found(other)
      expect(other.contents.mainFrame.send).not.toHaveBeenCalled()
    }
  })

  test('등록한 사이트의 탭이 그 주소로 가도 쓰지 않는다', async () => {
    accounts = [account('1', NET)]
    await found(open(fakeTab('t', 'a', LOGIN_NET)))
    await submit(open(fakeTab('t', 'a', LOGIN_NET)))
    expect(reveal).not.toHaveBeenCalled()
    expect(compare).not.toHaveBeenCalled()
  })

  test('묻는 동안 그 주소를 등록하면 제안을 거둔다', async () => {
    await submit(open(fakeTab('t', null, LOGIN_NET)))
    sites = [A, testSite('n', LOGIN_NET)]
    expect(autofill.savePrompt()).toBeNull()
  })

  test('팝업에서 로그인하면 띄운 임시 탭에서 묻는다', async () => {
    const tab = open(fakeTab('t', null, 'https://www.example.net/'))
    const popup = { ...fakeTab('pop', null, LOGIN_NET), parent: tab }
    tabs = [tab, popup]
    await submit(popup)
    expect(autofill.savePrompt()).toMatchObject({ siteId: NET })
  })

  test('관리할 계정은 지금 주소, 없으면 대표 도메인이 같은 주소의 것이다', () => {
    const idAt = (url: string, siteId: string | null = null): string | null => {
      open(fakeTab('t', siteId, url))
      return autofill.accountsId()
    }
    expect(idAt('https://www.example.net/')).toBe('web:https://www.example.net')
    accounts = [account('1', 'web:https://example.org'), account('2', NET)]
    expect(idAt('https://www.example.net/')).toBe(NET)
    expect(idAt(MAIN)).toBeNull()
    expect(idAt(MAIN, 'a')).toBe('a')
    active = null
    expect(autofill.accountsId()).toBeNull()
  })
})

describe('빠른 채팅 창처럼 채우기만 하는 화면', () => {
  const openPanel = (): ReturnType<typeof fakeTab> => {
    const panel = { ...fakeTab('chat', 'a'), fillOnly: true }
    tabs = [panel]
    active = null
    return panel
  }

  test('저장한 계정이 하나면 채운다', async () => {
    const panel = openPanel()
    await found(panel)
    expect(panel.contents.mainFrame.send).toHaveBeenCalledTimes(1)
  })

  test('제출한 값을 저장 확인에 쓰지 않는다', async () => {
    await submit(openPanel())
    expect(compare).not.toHaveBeenCalled()
  })
})

describe('프레임 안의 로그인 화면', () => {
  const TOP = 'https://dev.example.com/'
  const OTHER = 'https://ads.example.net/frame'

  test('꼭대기까지 같은 출처면 그 frame에 채운다', async () => {
    const tab = open(fakeTab('t', 'a', TOP))
    const inner = innerFrame(innerFrame(tab.contents.mainFrame, `${TOP}shell`), LOGIN)
    await autofill.onFormFound(tab.contents, inner)
    expect(inner.send.mock.calls).toEqual([
      ['site:fill', { username: 'user-1', password: 'pw-1' }, { url: LOGIN, overwrite: false }]
    ])
    expect(tab.contents.mainFrame.send).not.toHaveBeenCalled()
  })

  test('다른 출처의 frame에는 채우지 않고 저장도 묻지 않는다', async () => {
    const tab = open(fakeTab('t', 'a', TOP))
    const inner = innerFrame(tab.contents.mainFrame, OTHER)
    await autofill.onFormFound(tab.contents, inner)
    await autofill.onSubmitted(tab.contents, inner, CRED)
    expect(inner.send).not.toHaveBeenCalled()
    expect(autofill.savePrompt()).toBeNull()
  })

  test('사이의 frame이나 꼭대기가 다른 출처면 채우지 않는다', async () => {
    const tab = open(fakeTab('t', 'a', TOP))
    const between = innerFrame(innerFrame(tab.contents.mainFrame, OTHER), LOGIN)
    await autofill.onFormFound(tab.contents, between)
    const outside = open(fakeTab('t', 'a', OTHER))
    const embedded = innerFrame(outside.contents.mainFrame, LOGIN)
    await autofill.onFormFound(outside.contents, embedded)
    expect(between.send).not.toHaveBeenCalled()
    expect(embedded.send).not.toHaveBeenCalled()
  })

  test('같은 출처라도 다른 사이트의 화면에 끼워 넣은 로그인에는 채우지 않는다', async () => {
    const tab = open(fakeTab('t', 'a', B.url))
    const inner = innerFrame(tab.contents.mainFrame, LOGIN)
    await autofill.onFormFound(tab.contents, inner)
    expect(inner.send).not.toHaveBeenCalled()
  })

  test('주소는 사이트의 것이어도 sandbox로 출처가 없는 frame에는 채우지 않는다', async () => {
    const tab = open(fakeTab('t', 'a', TOP))
    const boxed = { ...innerFrame(tab.contents.mainFrame, LOGIN), origin: 'null' }
    await autofill.onFormFound(tab.contents, boxed)
    await autofill.onSubmitted(tab.contents, boxed, CRED)
    const inside = innerFrame(boxed, LOGIN)
    await autofill.onFormFound(tab.contents, inside)
    expect(boxed.send).not.toHaveBeenCalled()
    expect(inside.send).not.toHaveBeenCalled()
    expect(autofill.savePrompt()).toBeNull()
  })

  test('비밀번호를 푸는 동안 로그인 frame이 다른 화면으로 가면 보내지 않는다', async () => {
    const tab = open(fakeTab('t', 'a', TOP))
    const inner = innerFrame(tab.contents.mainFrame, LOGIN)
    const held = hold<Result<Credential>>()
    reveal.mockReturnValue(held.promise)
    const finding = autofill.onFormFound(tab.contents, inner)
    inner.url = MAIN
    held.resolve(REVEALED)
    await finding
    expect(inner.send).not.toHaveBeenCalled()
  })

  test('이 화면에 속하지 않는 frame은 무시한다', async () => {
    const tab = open(fakeTab('t', 'a', TOP))
    const stray = innerFrame(fakeFrame(TOP), LOGIN)
    await autofill.onFormFound(tab.contents, stray)
    expect(stray.send).not.toHaveBeenCalled()
  })

  test('frame에서 제출한 계정은 저장할지 묻는다', async () => {
    accounts = []
    const tab = open(fakeTab('t', 'a', TOP))
    await autofill.onSubmitted(tab.contents, innerFrame(tab.contents.mainFrame, LOGIN), CRED)
    expect(autofill.savePrompt()).toMatchObject({ siteId: 'a', username: 'user01' })
  })

  test('로그인 frame이 다른 화면으로 가면 계정 고르기를 거둔다', async () => {
    accounts = [account('1'), account('2')]
    const tab = open(fakeTab('t', 'a', TOP))
    const inner = innerFrame(tab.contents.mainFrame, LOGIN)
    await autofill.onFormFound(tab.contents, inner)
    expect(autofill.accountChoice()).not.toBeNull()
    inner.url = MAIN
    expect(autofill.accountChoice()).toBeNull()
    expect((await autofill.fill('1')).ok).toBe(false)
    expect(inner.send).not.toHaveBeenCalled()
  })

  test('frame에서 저장하지 않겠다고 답한 값은 다시 묻지 않는다', async () => {
    accounts = []
    const tab = open(fakeTab('t', 'a', TOP))
    const inner = innerFrame(tab.contents.mainFrame, LOGIN)
    await autofill.onSubmitted(tab.contents, inner, CRED)
    await answer(false)
    await autofill.onSubmitted(tab.contents, inner, CRED)
    expect(autofill.savePrompt()).toBeNull()
  })
})

describe('다른 계정으로 연 탭', () => {
  const accountTab = (accountId: string | null): ReturnType<typeof fakeTab> => {
    const tab = { ...fakeTab('t', 'a'), accountId }
    return open(tab)
  }

  test('계정이 여러 개여도 고른 계정만 채우고, 고르기를 띄우지 않는다', async () => {
    accounts = [account('1'), account('2')]
    const tab = accountTab('2')
    await found(tab)
    expect(reveal.mock.calls).toEqual([['2']])
    expect(tab.contents.mainFrame.send).toHaveBeenCalledTimes(1)
    expect(autofill.accountChoice()).toBeNull()
  })

  test('고른 계정을 지웠으면 다른 계정을 채우지 않는다', async () => {
    const tab = accountTab('gone')
    await found(tab)
    expect(reveal).not.toHaveBeenCalled()
  })

  test('새로 로그인 탭은 계정이 하나여도 채우지 않고, 고르는 띠는 보여 준다', async () => {
    const tab = accountTab(null)
    await found(tab)
    expect(reveal).not.toHaveBeenCalled()
    expect(autofill.accountChoice()).toEqual({ siteId: 'a', accounts: [account('1')] })
  })
})
