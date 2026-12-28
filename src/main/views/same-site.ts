import type { Site } from '../../shared/types'
import { parseWebUrl } from '../../shared/url-match'

/** 두 글자 국가 도메인 앞에 붙는 공용 이름. example.co.kr은 세 마디가 한 조직이다. */
const SHARED_SECOND_LEVEL: ReadonlySet<string> = new Set(
  (
    'ac ad co com ed edu es go gov gr hs kg lg mil ms ne net nm or org pe re sc ' +
    'busan chungbuk chungnam daegu daejeon gangwon gwangju gyeongbuk gyeonggi gyeongnam ' +
    'incheon jeju jeonbuk jeonnam seoul ulsan'
  ).split(' ')
)
/** 하위 이름마다 주인이 다른 서비스. */
const SHARED_HOSTS: ReadonlySet<string> = new Set([
  'amazonaws.com',
  'appspot.com',
  'atlassian.net',
  'azurewebsites.net',
  'blogspot.com',
  'cloudfront.net',
  'duckdns.org',
  'firebaseapp.com',
  'github.io',
  'gitlab.io',
  'herokuapp.com',
  'iptime.org',
  'netlify.app',
  'ngrok-free.app',
  'ngrok.io',
  'notion.site',
  'onrender.com',
  'pages.dev',
  'sharepoint.com',
  'tistory.com',
  'vercel.app',
  'web.app',
  'windows.net',
  'workers.dev'
])

/** 조직을 나타내는 대표 도메인. IP, 점이 없는 호스트, 공용 도메인에는 없다. */
function organizationDomain({ hostname }: URL): string | null {
  const labels = hostname.replace(/\.$/, '').split('.')
  const [second, top] = labels.slice(-2)
  if (!second || !top || !/[a-z]/.test(top)) return null
  if (SHARED_HOSTS.has(`${second}.${top}`)) return null
  const size = top.length === 2 && SHARED_SECOND_LEVEL.has(second) ? 3 : 2
  return labels.length >= size ? labels.slice(-size).join('.') : null
}

/** 등록한 사이트 중 하나와 대표 도메인이 같은지 본다. */
export function isSameOrganization(target: URL, sites: readonly Site[]): boolean {
  const domain = organizationDomain(target)
  if (domain === null) return false
  return sites.some((site) => {
    const url = parseWebUrl(site.url)
    return url !== null && organizationDomain(url) === domain
  })
}
