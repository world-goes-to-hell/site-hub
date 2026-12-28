export type Env = 'dev' | 'prod' | 'common'

export type IconColor =
  | 'navy'
  | 'blue'
  | 'teal'
  | 'green'
  | 'orange'
  | 'purple'
  | 'red'
  | 'gray'

export interface Site {
  readonly id: string
  readonly name: string
  readonly url: string
  /** 구분 경로. '/' 또는 '/a/b' (끝의 '/' 없음) */
  readonly scope: string
  readonly project: string | null
  readonly env: Env
  readonly favorite: boolean
  readonly color: IconColor
  readonly autoOpen: boolean
  readonly notify: boolean
  readonly order: number
}

export type SiteInput = Omit<Site, 'id' | 'order'>

export type Result<T> = { ok: true; value: T } | { ok: false; reason: string }

/** 저장한 계정. 비밀번호는 들어 있지 않다. */
export interface AccountSummary {
  readonly id: string
  readonly siteId: string
  readonly label: string
  readonly username: string
}

export interface AccountInput {
  /** 있으면 그 계정을 수정한다. */
  readonly id?: string
  readonly siteId: string
  readonly label: string
  readonly username: string
  /** 수정할 때 비우면 저장한 비밀번호를 유지한다. */
  readonly password: string
}

/** 저장할 수 있는 글자 수. 표시 이름을 비우면 아이디를 쓰므로 아이디보다 짧으면 안 된다. */
export const ACCOUNT_LIMITS = { label: 256, username: 256, password: 1024 } as const

/** Chrome 북마크에서 읽은 것. 이름과 주소만 가져온다. */
export interface Bookmark {
  readonly name: string
  readonly url: string
  /** '북마크바 / 업무' 같은 폴더 경로. */
  readonly folder: string
}

export interface BookmarkEntry extends Bookmark {
  /** 같은 주소로 등록한 사이트의 환경. 등록하지 않았으면 null. */
  readonly registered: Env | null
}

export interface BookmarkList {
  readonly items: readonly BookmarkEntry[]
  /** 있지만 읽지 못한 북마크 파일의 수. */
  readonly unreadable: number
}

export interface ImportTarget {
  readonly project: string | null
  readonly env: Env
}

export interface ImportFailure {
  readonly name: string
  readonly reason: string
}

export interface ImportReport {
  readonly imported: number
  readonly failed: readonly ImportFailure[]
}
