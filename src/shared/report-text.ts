import { parseWebUrl } from './url-match'
import { PASSWORD_KEY, TOKEN_KEY } from './secret-names'

/** 오류 제보에 담는 것. */
export interface Report {
  readonly site: string
  readonly env: string
  readonly url: string
  readonly time: Date
  readonly version: string
  /** 화면의 콘솔 오류. */
  readonly errors: readonly string[]
  /** '500 POST https://…' 꼴의 실패한 요청. */
  readonly requests: readonly string[]
}

const MASK = '***'
/** 모은 문구 하나를 제보 글에 적는 길이. */
const LINE_LIMIT = 300
/** 정규식에 넣는 글의 길이. 아주 긴 주소에서 오래 걸리지 않게 한다. */
const INPUT_LIMIT = 8000
/** 검색 값에는 '('와 '''가 그대로 남으므로 주소를 거기서 끊지 않는다. */
const URL_IN_TEXT = /https?:\/\/[^\s"<>]+/gi
/** 주소 끝에 붙어 온 문장 부호. */
const TRAILING = /[)\]}'.,:;\\]+$/
/** 서버 주소 없이 적은 '?a=1&b=2'. */
const RELATIVE_QUERY = /\?(?:[\w.%[\]-]*&)*[\w.%[\]-]+=[^\s"<>#]*/g

/** 값 대신 상태를 적은 말은 가리지 않는다. */
const PLAIN_WORD = String.raw`(?!(?:undefined|null|required|failed|true|false|empty|invalid|expired|missing)\b)`
/** 따옴표로 묶었거나, JSON 문자열 안에서 '\"'로 묶었거나, 묶지 않은 값. */
const QUOTED = String.raw`\\"(?:(?!\\").)*\\"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`
const VALUE = String.raw`${PLAIN_WORD}(?:${QUOTED}|[^\s,&;}]+)`
/** 비밀번호에는 구분 문자도 들어가므로 빈칸까지 가린다. 앞에서 이미 가린 자리는 두지 않는다. */
const PASSWORD_VALUE = String.raw`${PLAIN_WORD}(?!\*\*\*)(?:${QUOTED}|\S+)`
const SEPARATOR = String.raw`(?:\\?["'])?\s*[:=]\s*`
const AUTH_SCHEME = String.raw`(?:(?:bearer|basic|token|apikey|jwt|digest)\s+)?`

/** 글에서 가리는 것. 앞의 것부터 적용한다. */
const SECRETS: readonly (readonly [RegExp, string])[] = [
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, MASK],
  [/(\b(?:set-)?cookie["']?\s*:\s*)[^\n]+/gi, `$1${MASK}`],
  [
    new RegExp(
      `(authorization${SEPARATOR}(?:\\\\?["'])?)${PLAIN_WORD}${AUTH_SCHEME}[^\\s,;}"'\\\\]+`,
      'gi'
    ),
    `$1${MASK}`
  ],
  [/\b(bearer\s+)[\w.~+/=-]+/gi, `$1${MASK}`],
  [
    new RegExp(`(?<![\\w-])((?:${PASSWORD_KEY})${SEPARATOR})${PASSWORD_VALUE}`, 'gi'),
    `$1${MASK}`
  ],
  [new RegExp(`(?<![\\w-])((?:${TOKEN_KEY})${SEPARATOR})${VALUE}`, 'gi'), `$1${MASK}`],
  [
    /[\w.+-]+(?:@|%40)(?!\d+x\.(?:png|jpe?g|gif|svg|webp))[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g,
    MASK
  ],
  [/(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\s*-?\s*[1-8]\d{6}(?!\d)/g, MASK],
  [
    /(?<!\d)(?:\+82[- .]?(?:\(0\))?1?\d{1,2}|\(?0(?:1[016789]|2|[3-6][1-5]|70)\)?)(?:\s*[-.]\s*|\s*)\d{3,4}(?:\s*[-.]\s*|\s*)\d{4}(?!\d)/g,
    MASK
  ]
]
/** 글자와 숫자가 섞인 24자 이상은 세션 값이나 키로 본다. */
const LONG_TOKEN = /\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{24,}\b/g
/**
 * '_'나 '-'로 나눈 조각 하나가 이름의 꼴인지 본다. 낱말(user, gridView, UserServiceImpl2)과 짧은 숫자다.
 * 무작위 값은 소문자, 대문자, 숫자가 섞여 있다. 나누는 길이 하나뿐이어야 긴 글에서 멈추지 않는다.
 */
const NAME_PART =
  /^(?:\d{0,8}|[A-Za-z]|(?:[a-z]+|[A-Z][a-z]+|[A-Z]{2,}(?=[A-Z][a-z]|\d|$))(?:[A-Z][a-z]+|[A-Z]{2,}(?=[A-Z][a-z]|\d|$)|\d{1,4}(?!\d))*)$/

/** 화면, 함수, 테이블의 이름과 'ERR_2026_DENIED' 같은 코드는 제보의 단서라 남긴다. */
const maskToken = (word: string): string =>
  word.split(/[_-]/).every((part) => NAME_PART.test(part)) ? word : MASK

const maskPlain = (text: string): string =>
  SECRETS.reduce((done, [pattern, to]) => done.replace(pattern, to), text).replace(
    LONG_TOKEN,
    maskToken
  )

/** 끝의 문장 부호를 떼고 가린 뒤 다시 붙인다. */
function keepingTail(text: string, mask: (body: string) => string): string {
  const tail = TRAILING.exec(text)?.[0] ?? ''
  return `${mask(text.slice(0, text.length - tail.length))}${tail}`
}

/** '?a=1&b=2'의 값을 가린다. 이름은 어떤 화면인지 아는 데 쓰되, 비밀처럼 생긴 것은 가린다. */
function maskValues(pairs: string): string {
  return pairs
    .split('&')
    .map((pair) => {
      const at = pair.indexOf('=')
      return at < 0 ? maskPlain(pair) : `${maskPlain(pair.slice(0, at))}=${MASK}`
    })
    .join('&')
}

function maskHash(hash: string): string {
  const at = hash.indexOf('?')
  if (at >= 0) return `${maskPlain(hash.slice(0, at))}?${maskValues(hash.slice(at + 1))}`
  return hash.includes('=') ? maskValues(hash) : maskPlain(hash)
}

export function maskUrl(url: string): string {
  const parsed = parseWebUrl(url)
  if (!parsed) return maskPlain(url.slice(0, INPUT_LIMIT))
  const { origin, pathname, search, hash } = parsed
  const path = maskPlain(pathname.replace(/;[^/]*/g, ''))
  return `${origin}${path}${maskValues(search)}${maskHash(hash)}`
}

/** 주소는 주소대로, 나머지는 글대로 가린다. */
export function maskText(text: string): string {
  const input = text.slice(0, INPUT_LIMIT)
  const urls = input.match(URL_IN_TEXT) ?? []
  const maskPart = (part: string): string =>
    maskPlain(part.replace(RELATIVE_QUERY, (query) => keepingTail(query, maskValues)))
  return input
    .split(URL_IN_TEXT)
    .map((part, index) => {
      const url = index < urls.length ? keepingTail(urls[index], maskUrl) : ''
      return `${maskPart(part)}${url}`
    })
    .join('')
}

function timeText(time: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  const day = `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`
  return `${day} ${two(time.getHours())}:${two(time.getMinutes())}`
}

/** 가린 뒤에 줄인다. 먼저 줄이면 잘린 비밀값이 남는다. */
function line(item: string): string {
  const masked = maskText(item)
  return `- ${masked.length > LINE_LIMIT ? `${masked.slice(0, LINE_LIMIT)}…` : masked}`
}

const listed = (items: readonly string[]): string[] =>
  items.length === 0 ? ['- 없음'] : items.map(line)

export function reportText({ site, env, url, time, version, errors, requests }: Report): string {
  return [
    '[오류 제보]',
    `사이트: ${site} (${env})`,
    `주소: ${maskUrl(url)}`,
    `시각: ${timeText(time)}`,
    `앱: Site.Hub ${version}`,
    '',
    '증상: ',
    '',
    '화면 오류',
    ...listed(errors),
    '',
    '실패한 요청',
    ...listed(requests)
  ].join('\n')
}
