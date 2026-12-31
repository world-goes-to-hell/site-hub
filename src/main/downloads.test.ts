import { join } from 'node:path'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { DownloadEntry } from '../shared/ipc-shell'
import { createDownloads, type DownloadItemLike, type Downloads } from './downloads'

type State = 'progressing' | 'completed' | 'cancelled' | 'interrupted'

function fakeItem(name: string, total = 100) {
  let received = 0
  let path = ''
  const listeners = new Map<string, (event: unknown, state: State) => void>()
  const cancel = vi.fn(() => listeners.get('done')?.({}, 'cancelled'))
  const item: DownloadItemLike = {
    getFilename: () => name,
    getSavePath: () => path,
    getReceivedBytes: () => received,
    getTotalBytes: () => total,
    cancel,
    on: (event, listener) => listeners.set(event, listener),
    once: (event, listener) => listeners.set(event, listener)
  }
  return {
    item,
    cancel,
    save: (to: string) => (path = to),
    receive(bytes: number) {
      received = bytes
      listeners.get('updated')?.({}, 'progressing')
    },
    /** 이어받을 수 있게 끊기면 done 대신 updated가 온다. */
    interrupt: () => listeners.get('updated')?.({}, 'interrupted'),
    finish: (state: State) => listeners.get('done')?.({}, state)
  }
}

const publish = vi.fn<(list: readonly DownloadEntry[]) => void>()
const openPath = vi.fn<(path: string) => Promise<string>>()
const showInFolder = vi.fn<(path: string) => void>()
const createThumbnail = vi.fn<(path: string) => Promise<string | null>>()
let downloads: Downloads

beforeEach(() => {
  vi.resetAllMocks()
  openPath.mockResolvedValue('')
  downloads = createDownloads({ publish, openPath, showInFolder, createThumbnail })
})

const saved = (name: string): string => join('C:', 'down', name)

/** 고른 곳에 끝까지 받은 항목. */
function completed(name: string): string {
  const file = fakeItem(name)
  downloads.track(file.item)
  file.save(saved(name))
  file.finish('completed')
  return downloads.list()[0].id
}

describe('사진 미리보기', () => {
  test('다 받은 사진만 만든다', async () => {
    createThumbnail.mockResolvedValue('data:image/png;base64,AA')
    expect(await downloads.thumbnail(completed('사진.JPG'))).toBe('data:image/png;base64,AA')
    expect(createThumbnail).toHaveBeenCalledExactlyOnceWith(saved('사진.JPG'))

    const running = fakeItem('b.png')
    downloads.track(running.item)
    running.save(saved('b.png'))
    expect(await downloads.thumbnail(downloads.list()[0].id)).toBeNull()
    expect(await downloads.thumbnail(completed('보고서.pdf'))).toBeNull()
    expect(await downloads.thumbnail('없음')).toBeNull()
    expect(createThumbnail).toHaveBeenCalledOnce()
  })

  test('파일이 없어졌거나 깨졌으면 null이다', async () => {
    createThumbnail.mockRejectedValue(new Error('no thumbnail'))
    expect(await downloads.thumbnail(completed('a.png'))).toBeNull()
  })
})

describe('내려받기 목록', () => {
  test('받는 동안 진행률을 알리고, 끝나면 저장한 이름을 보인다', () => {
    const file = fakeItem('보고서.pdf', 200)
    downloads.track(file.item)
    expect(downloads.list()).toMatchObject([{ name: '보고서.pdf', status: 'progressing' }])
    file.save(saved('보고서 (1).pdf'))
    file.receive(50)
    expect(downloads.list()[0]).toMatchObject({ received: 50, total: 200 })
    file.finish('completed')
    expect(downloads.list()[0]).toMatchObject({
      name: '보고서 (1).pdf',
      status: 'done',
      canOpen: true
    })
  })

  test('새 항목이 앞에 오고, 같은 퍼센트는 다시 알리지 않는다', () => {
    const first = fakeItem('a.txt', 100_000)
    downloads.track(first.item)
    downloads.track(fakeItem('b.txt').item)
    expect(downloads.list().map((entry) => entry.name)).toEqual(['b.txt', 'a.txt'])
    publish.mockClear()
    first.receive(100)
    first.receive(200)
    expect(publish).not.toHaveBeenCalled()
    first.receive(2000)
    expect(publish).toHaveBeenCalledTimes(1)
  })

  test('저장 창에서 취소한 항목은 목록에 남기지 않는다', () => {
    const file = fakeItem('a.txt')
    downloads.track(file.item)
    file.finish('cancelled')
    expect(downloads.list()).toEqual([])
  })

  test('받다가 취소하거나 끊기면 그렇게 표시한다', () => {
    const file = fakeItem('a.txt')
    downloads.track(file.item)
    file.save(saved('a.txt'))
    downloads.cancel(downloads.list()[0].id)
    expect(file.cancel).toHaveBeenCalledOnce()
    expect(downloads.list()[0]).toMatchObject({ status: 'cancelled', canOpen: false })
    const broken = fakeItem('b.txt')
    downloads.track(broken.item)
    broken.save(saved('b.txt'))
    broken.finish('interrupted')
    expect(downloads.list()[0].status).toBe('failed')
  })

  test('이어받을 수 있게 끊긴 항목은 받지 못함으로 보이고, 지우면 내려받기를 그만둔다', () => {
    const file = fakeItem('a.txt')
    downloads.track(file.item)
    file.save(saved('a.txt'))
    file.interrupt()
    expect(downloads.list()[0]).toMatchObject({ status: 'failed', canOpen: false })
    file.receive(60)
    expect(downloads.list()[0]).toMatchObject({ status: 'progressing', received: 60 })
    file.interrupt()
    downloads.clear()
    expect(downloads.list()).toEqual([])
    expect(file.cancel).toHaveBeenCalledOnce()
  })

  test('끝난 항목을 지울 때는 취소를 부르지 않는다', () => {
    const file = fakeItem('a.txt')
    downloads.track(file.item)
    file.save(saved('a.txt'))
    file.finish('completed')
    downloads.clear()
    expect(file.cancel).not.toHaveBeenCalled()
  })

  test('받은 파일을 열고 폴더에서 보인다', async () => {
    const id = completed('a.pdf')
    expect(await downloads.open(id)).toEqual({ ok: true, value: null })
    expect(downloads.reveal(id).ok).toBe(true)
    expect(openPath).toHaveBeenCalledWith(saved('a.pdf'))
    expect(showInFolder).toHaveBeenCalledWith(saved('a.pdf'))
  })

  test.each([
    'setup.exe',
    'SETUP.MSI',
    'run.bat',
    'a.pdf.cmd',
    'x.ps1',
    'y.vbs',
    'z.js',
    'link.lnk',
    'k.reg',
    'j.jar',
    'disk.iso',
    'macro.xlsm',
    'noext'
  ])('실행될 수 있는 파일(%s)은 열지 않는다', async (name) => {
    const id = completed(name)
    expect(downloads.list()[0].canOpen).toBe(false)
    expect((await downloads.open(id)).ok).toBe(false)
    expect(openPath).not.toHaveBeenCalled()
  })

  test('열지 못하거나 없는 항목이면 이유를 알린다', async () => {
    const id = completed('a.pdf')
    openPath.mockResolvedValue('no app')
    expect((await downloads.open(id)).ok).toBe(false)
    expect((await downloads.open('gone')).ok).toBe(false)
    expect(downloads.reveal('gone').ok).toBe(false)
  })

  test('지우기는 끝난 것만 지운다', () => {
    completed('a.pdf')
    downloads.track(fakeItem('b.txt').item)
    downloads.clear()
    expect(downloads.list().map((entry) => entry.name)).toEqual(['b.txt'])
  })

  test('오래된 끝난 항목부터 버려 50개까지만 둔다', () => {
    for (let index = 0; index < 55; index += 1) completed(`${index}.txt`)
    expect(downloads.list()).toHaveLength(50)
    expect(downloads.list()[0].name).toBe('54.txt')
  })
})
