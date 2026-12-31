import { basename, extname, normalize } from 'node:path'
import type { DownloadEntry, DownloadStatus } from '../shared/ipc-shell'
import type { Result } from '../shared/types'
import { fail } from './store/list-file'

type ItemState = 'progressing' | 'completed' | 'cancelled' | 'interrupted'
type ItemListener = (event: unknown, state: ItemState) => void

/** electron의 DownloadItem에서 쓰는 부분. */
export interface DownloadItemLike {
  getFilename(): string
  getSavePath(): string
  getReceivedBytes(): number
  getTotalBytes(): number
  cancel(): void
  on(event: 'updated', listener: ItemListener): unknown
  once(event: 'done', listener: ItemListener): unknown
}

export interface DownloadsDeps {
  publish(list: readonly DownloadEntry[]): void
  /** 연결된 프로그램으로 연다. 실패하면 이유를 돌려준다. */
  openPath(path: string): Promise<string>
  showInFolder(path: string): void
  /** 사진 파일의 작은 그림(data URL). */
  createThumbnail(path: string): Promise<string | null>
}

export interface Downloads {
  track(item: DownloadItemLike): void
  /** 최근에 받은 것부터다. */
  list(): readonly DownloadEntry[]
  cancel(id: string): void
  open(id: string): Promise<Result<null>>
  reveal(id: string): Result<null>
  /** 다 받은 사진만 만든다. 파일이 없거나 깨졌으면 null이다. */
  thumbnail(id: string): Promise<string | null>
  /** 끝난 항목을 목록에서 지운다. 파일은 그대로다. */
  clear(): void
}

const LIMIT = 50
const DONE: Result<null> = { ok: true, value: null }
const NOT_FOUND = '받은 파일을 찾을 수 없습니다.'
const NOT_OPENED = '파일을 열지 못했습니다. 폴더에서 확인하세요.'
const RISKY = '실행될 수 있는 파일은 여기에서 열지 않습니다. 폴더에서 확인한 뒤 여세요.'

/**
 * 누르면 바로 열어도 되는 형식만 적는다. 실행 파일의 형식은 다 적을 수 없으므로
 * 막을 것이 아니라 허용할 것을 고른다. 매크로 전용 형식(xlsm 등)은 넣지 않는다.
 * 옛 Office 형식(doc, xls, ppt)은 매크로를 담을 수 있지만, 업무 시스템이 흔히 내려주므로 넣는다.
 * 매크로를 실행할지는 Office의 보안 설정에 맡긴다.
 */
const OPENABLE: ReadonlySet<string> = new Set(
  (
    '.pdf .txt .csv .log .md .json .xml .png .jpg .jpeg .gif .bmp .webp .mp3 .wav .mp4 .mov ' +
    '.avi .mkv .doc .docx .xls .xlsx .ppt .pptx .hwp .hwpx .odt .ods .odp .zip .7z'
  ).split(' ')
)

const IMAGES: ReadonlySet<string> = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'])

const STATUS: Record<ItemState, DownloadStatus> = {
  progressing: 'progressing',
  completed: 'done',
  cancelled: 'cancelled',
  interrupted: 'failed'
}

const isOpenable = (path: string): boolean => OPENABLE.has(extname(path).toLowerCase())

interface Tracked {
  readonly entry: DownloadEntry
  readonly path: string
  readonly item: DownloadItemLike
  /** done을 받았다. 그 뒤에는 item에 아무것도 시키지 않는다. */
  readonly settled: boolean
}

function read(id: string, item: DownloadItemLike, state: ItemState, settled: boolean): Tracked {
  const status = STATUS[state]
  const path = item.getSavePath()
  const entry = {
    id,
    name: path ? basename(path) : item.getFilename(),
    status,
    received: item.getReceivedBytes(),
    total: item.getTotalBytes(),
    canOpen: status === 'done' && isOpenable(path)
  }
  return { entry, path, item, settled }
}

/** 화면에 보이는 것이 달라졌는지 본다. 받는 동안에는 퍼센트 단위로만 알린다. */
const shownAs = ({ name, status, received, total }: DownloadEntry): string =>
  JSON.stringify([name, status, total > 0 ? Math.floor((received * 100) / total) : received >> 20])

class DownloadList implements Downloads {
  private items: readonly Tracked[] = []
  private nextId = 0

  constructor(private readonly deps: DownloadsDeps) {}

  track(item: DownloadItemLike): void {
    this.nextId += 1
    const id = `d${this.nextId}`
    this.replace([read(id, item, 'progressing', false), ...this.items])
    // 이어받을 수 있게 끊기면 done 없이 'interrupted'가 온다.
    item.on('updated', (_event, state) => this.update(read(id, item, state, false)))
    item.once('done', (_event, state) => {
      // 저장 창에서 취소하면 저장할 곳이 없다. 받으려던 것이 아니므로 남기지 않는다.
      if (state === 'cancelled' && !item.getSavePath()) this.remove(id)
      else this.update(read(id, item, state, true))
    })
  }

  list(): readonly DownloadEntry[] {
    return this.items.map(({ entry }) => entry)
  }

  cancel(id: string): void {
    const found = this.find(id)
    if (found?.entry.status === 'progressing') found.item.cancel()
  }

  async open(id: string): Promise<Result<null>> {
    const found = this.find(id)
    if (found?.entry.status !== 'done') return fail(NOT_FOUND)
    if (!found.entry.canOpen) return fail(RISKY)
    return (await this.deps.openPath(found.path)) === '' ? DONE : fail(NOT_OPENED)
  }

  reveal(id: string): Result<null> {
    const found = this.find(id)
    if (!found?.path) return fail(NOT_FOUND)
    this.deps.showInFolder(found.path)
    return DONE
  }

  async thumbnail(id: string): Promise<string | null> {
    const found = this.find(id)
    if (found?.entry.status !== 'done') return null
    if (!IMAGES.has(extname(found.path).toLowerCase())) return null
    // Windows는 경로에 '/'가 섞이면 미리보기를 만들지 못한다.
    return this.deps.createThumbnail(normalize(found.path)).catch(() => null)
  }

  clear(): void {
    const stalled = this.items.filter(
      ({ entry, settled }) => !settled && entry.status !== 'progressing'
    )
    this.replace(this.items.filter(({ entry }) => entry.status === 'progressing'))
    // 끊긴 채 남은 것은 나중에 다시 받기 시작할 수 있으므로 그만두게 한다.
    stalled.forEach(({ item }) => item.cancel())
  }

  private find(id: string): Tracked | undefined {
    return this.items.find(({ entry }) => entry.id === id)
  }

  private update(next: Tracked): void {
    const before = this.find(next.entry.id)
    if (!before || shownAs(before.entry) === shownAs(next.entry)) return
    this.replace(this.items.map((each) => (each === before ? next : each)))
  }

  private remove(id: string): void {
    this.replace(this.items.filter(({ entry }) => entry.id !== id))
  }

  /** 받는 중인 것은 버리지 않는다. */
  private replace(items: readonly Tracked[]): void {
    const running = items.filter(({ entry }) => entry.status === 'progressing').length
    let room = Math.max(0, LIMIT - running)
    this.items = items.filter(({ entry }) => entry.status === 'progressing' || room-- > 0)
    this.deps.publish(this.list())
  }
}

export function createDownloads(deps: DownloadsDeps): Downloads {
  return new DownloadList(deps)
}
