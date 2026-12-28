import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import * as fsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findBookmarkFiles, parseChromeBookmarks, readChromeBookmarks } from './bookmarks'

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>()
  return { ...original, readFile: vi.fn(original.readFile), open: vi.fn(original.open) }
})

const link = (name: unknown, url: unknown): object => ({ type: 'url', name, url })
const folder = (name: string, ...children: object[]): object => ({
  type: 'folder',
  name,
  children
})
const chrome = (...bar: object[]): object => ({ roots: { bookmark_bar: folder('북마크바', ...bar) } })

describe('parseChromeBookmarks', () => {
  it('중첩 폴더의 경로를 함께 돌려준다', () => {
    const json = {
      version: 1,
      roots: {
        bookmark_bar: folder('북마크바', folder('업무', folder('개발', link('CRM', 'https://a.kr/g')))),
        other: folder('기타 북마크', link('메일', 'http://mail.kr/')),
        sync_transaction_version: '3'
      }
    }
    expect(parseChromeBookmarks(json)).toEqual([
      { name: 'CRM', url: 'https://a.kr/g', folder: '북마크바 / 업무 / 개발' },
      { name: '메일', url: 'http://mail.kr/', folder: '기타 북마크' }
    ])
  })

  it('http와 https 주소만 남긴다', () => {
    const json = chrome(
      link('웹', 'https://a.kr/'),
      link('설정', 'chrome://settings'),
      link('스크립트', 'javascript:alert(1)'),
      link('파일', 'file:///C:/a.txt'),
      link('데이터', 'data:text/html,hi'),
      link('ftp', 'ftp://a.kr/'),
      link('잘못', 'https://'),
      link('한 줄', 'https:a.kr'),
      link('줄바꿈', 'https://a.kr/x\ny')
    )
    expect(parseChromeBookmarks(json).map((item) => item.name)).toEqual(['웹'])
  })

  it('아이디나 비밀번호가 든 주소는 버린다', () => {
    const json = chrome(
      link('계정', 'https://user:pass@a.kr/'),
      link('아이디', 'https://user@a.kr/'),
      link('정상', 'https://a.kr/')
    )
    expect(parseChromeBookmarks(json).map((item) => item.name)).toEqual(['정상'])
  })

  it('같은 주소는 처음 것만 남기고, 경로·검색어·해시가 다르면 따로 본다', () => {
    const json = chrome(
      link('처음', 'https://A.kr:443/aaa/'),
      link('중복', 'https://a.kr/aaa'),
      link('다른 경로', 'https://a.kr/bbb'),
      link('검색어', 'https://a.kr/aaa?x=1'),
      link('해시', 'https://a.kr/aaa#/admin')
    )
    expect(parseChromeBookmarks(json).map((item) => item.name)).toEqual([
      '처음',
      '다른 경로',
      '검색어',
      '해시'
    ])
  })

  it('이름은 100자로 줄이고 제어 문자를 지우며, 비었으면 host를 쓴다', () => {
    const json = chrome(
      link('가'.repeat(500), 'https://a.kr/1'),
      link('첫\n둘\u202E셋', 'https://a.kr/2'),
      link('   ', 'https://mail.a.kr/'),
      link(7, 'https://n.a.kr/'),
      link('😀'.repeat(200), 'https://a.kr/3')
    )
    const names = parseChromeBookmarks(json).map((item) => item.name)
    expect(names.slice(0, 4)).toEqual(['가'.repeat(100), '첫 둘 셋', 'mail.a.kr', 'n.a.kr'])
    expect(names[4]).toBe('😀'.repeat(100))
  })

  it('너무 긴 주소와 너무 깊은 폴더는 건너뛴다', () => {
    const deep = Array.from({ length: 100 }).reduce<object>(
      (child) => folder('하위', child),
      link('깊음', 'https://a.kr/deep')
    )
    const json = chrome(link('긺', `https://a.kr/${'x'.repeat(3000)}`), deep)
    expect(parseChromeBookmarks(json)).toEqual([])
  })

  it.each([
    null,
    undefined,
    'text',
    7,
    [],
    {},
    { roots: null },
    { roots: [] },
    { roots: { bookmark_bar: 'x' } },
    { roots: { bookmark_bar: { type: 'folder', children: 'x' } } },
    { roots: { bookmark_bar: { type: 'folder', children: [null, 1, { type: 'url' }] } } }
  ])('형식이 다르면 빈 배열이다: %j', (json) => {
    expect(parseChromeBookmarks(json)).toEqual([])
  })
})

describe('Chrome 프로필의 북마크 파일', () => {
  let local: string

  const userData = (): string => join(local, 'Google', 'Chrome', 'User Data')

  async function put(profile: string, file: string, content: unknown): Promise<void> {
    await mkdir(join(userData(), profile), { recursive: true })
    const text = typeof content === 'string' ? content : JSON.stringify(content)
    await writeFile(join(userData(), profile, file), text)
  }

  beforeEach(async () => {
    local = await mkdtemp(join(tmpdir(), 'hub-bookmarks-'))
    vi.mocked(fsPromises.readFile).mockClear()
    vi.mocked(fsPromises.open).mockClear()
  })

  afterEach(async () => {
    await rm(local, { recursive: true, force: true })
  })

  it('Default와 Profile 폴더의 Bookmarks, AccountBookmarks만 찾는다', async () => {
    await put('Default', 'Bookmarks', chrome())
    await put('Default', 'Login Data', 'secret')
    await put('Default', 'Bookmarks.bak', chrome())
    await put('Profile 2', 'AccountBookmarks', chrome())
    await put('Profile 10', 'Bookmarks', chrome())
    await put('System Profile', 'Bookmarks', chrome())
    await put('Guest Profile', 'Bookmarks', chrome())
    expect(await findBookmarkFiles(local)).toEqual([
      join(userData(), 'Default', 'Bookmarks'),
      join(userData(), 'Profile 2', 'AccountBookmarks'),
      join(userData(), 'Profile 10', 'Bookmarks')
    ])
  })

  it('Chrome이 없거나 경로를 모르면 빈 목록이다', async () => {
    expect(await findBookmarkFiles(local)).toEqual([])
    expect(await findBookmarkFiles('')).toEqual([])
    expect(await findBookmarkFiles('relative/dir')).toEqual([])
    expect(await readChromeBookmarks(local)).toEqual({ bookmarks: [], unreadable: 0 })
  })

  it('여러 파일을 합치고 같은 주소는 한 번만 담는다', async () => {
    await put('Default', 'Bookmarks', chrome(link('가', 'https://a.kr/')))
    await put(
      'Profile 1',
      'AccountBookmarks',
      `\uFEFF${JSON.stringify(chrome(link('중복', 'https://a.kr'), link('나', 'https://b.kr/')))}`
    )
    const read = await readChromeBookmarks(local)
    expect(read.bookmarks.map((item) => item.name)).toEqual(['가', '나'])
    expect(read.unreadable).toBe(0)
  })

  it('깨졌거나 너무 큰 파일은 건너뛰고 수를 알린다', async () => {
    await put('Default', 'Bookmarks', '{broken')
    await put('Profile 1', 'Bookmarks', ' '.repeat(21 * 1024 * 1024))
    await put('Profile 2', 'Bookmarks', chrome(link('가', 'https://a.kr/')))
    const read = await readChromeBookmarks(local)
    expect(read.bookmarks.map((item) => item.name)).toEqual(['가'])
    expect(read.unreadable).toBe(2)
  })

  it('북마크 파일 말고는 열지 않는다', async () => {
    await put('Default', 'Bookmarks', chrome(link('가', 'https://a.kr/')))
    await put('Default', 'Login Data', 'secret')
    await put('Default', 'Cookies', 'secret')
    await put('', 'Local State', 'secret')
    await readChromeBookmarks(local)
    const opened = [
      ...vi.mocked(fsPromises.readFile).mock.calls,
      ...vi.mocked(fsPromises.open).mock.calls
    ].map(([path]) => path)
    expect(opened).toEqual([join(userData(), 'Default', 'Bookmarks')])
  })
})
