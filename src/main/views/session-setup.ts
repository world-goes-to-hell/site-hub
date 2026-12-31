import type { Session, WebContents } from 'electron'
import type { Site } from '../../shared/types'
import { matchSite, parseWebUrl, screenEnv } from '../../shared/url-match'

export type PermissionDecision = 'allow' | 'deny' | 'ask'
export type MediaKind = 'video' | 'audio'

export interface MediaQuestion {
  readonly site: Site
  readonly origin: string
  readonly kinds: readonly MediaKind[]
}

export interface CertificateProblem {
  readonly url: string
  /** 요청할 때 탭이나 팝업이 보여 주던 화면의 주소. */
  readonly pageUrl: string
  readonly fingerprint: string
  readonly isMainFrame: boolean
}

export interface CertificateQuestion extends CertificateProblem {
  readonly site: Site
  readonly error: string
}

export type CertificateDecision =
  | { kind: 'block' }
  /** 이번 실행에서 이미 승인했다. */
  | { kind: 'trust'; key: string }
  /** key는 승인하면 기억할 값이다. */
  | { kind: 'ask'; site: Site; key: string }

export interface SessionGuardDeps {
  sites(): readonly Site[]
  /** contents가 띄운 화면 위에 묻는다. 기본 선택은 거부다. */
  confirmMedia(question: MediaQuestion, contents: WebContents): Promise<boolean>
  confirmCertificate(question: CertificateQuestion, contents: WebContents): Promise<boolean>
}

export interface SessionGuard {
  /**
   * 로그인 공간에 권한 정책을 건다. siteId가 null이면 임시 탭이다.
   * quiet면 알림을 주지 않는다. 다른 계정의 소식이 내 알림에 섞인다.
   */
  protect(target: Session, siteId: string | null, quiet?: boolean): void
  /**
   * 인증서 오류가 있어도 열지 정한다. siteId는 화면을 띄운 탭의 사이트다.
   * mayAsk가 false면 묻는 창을 띄우지 않고, 이미 승인한 인증서만 받는다.
   */
  trustCertificate(
    problem: CertificateProblem & { readonly error: string },
    siteId: string | null,
    contents: WebContents,
    mayAsk?: boolean
  ): Promise<boolean>
  /** 사이트 정보가 바뀐 뒤에 부른다. 운영 사이트가 쓰게 된 origin의 승인을 거둔다. */
  sync(): void
}

/** 승인한 인증서. */
interface Approval {
  readonly origin: string
  /** 이 승인으로 연결한 적이 있는 로그인 공간. */
  readonly sessions: ReadonlySet<Session>
}

/** 등록한 주소와 관계없이 허용한다. 읽는 권한은 없다. */
const HARMLESS: ReadonlySet<string> = new Set(['clipboard-sanitized-write', 'fullscreen'])

function originOf(url: string): string | null {
  return parseWebUrl(url)?.origin ?? null
}

export function isPermissionAllowed(
  permission: string,
  origin: string,
  site: Site | null
): PermissionDecision {
  if (HARMLESS.has(permission)) return 'allow'
  const requester = originOf(origin)
  if (!site || requester === null || requester !== originOf(site.url)) return 'deny'
  if (permission === 'notifications') return site.notify ? 'allow' : 'deny'
  return permission === 'media' ? 'ask' : 'deny'
}

/** 다른 항목의 경로가 아니면, 구분 경로 밖이라도 origin이 같을 때 현재 사이트로 본다. */
function certificateOwner(url: string, siteId: string | null, sites: readonly Site[]): Site | null {
  const matched = matchSite(url, sites, siteId ?? undefined)
  if (matched) return matched
  const current = sites.find((site) => site.id === siteId)
  return current && originOf(current.url) === originOf(url) ? current : null
}

/**
 * 받아들인 연결을 다시 쓰는 요청에는 인증서 오류가 생기지 않는다. 경로만 다른 운영 화면도
 * 확인 없이 열리므로, 운영 사이트가 하나라도 있는 origin에는 예외를 두지 않는다.
 */
function isProdOrigin(origin: string | null, sites: readonly Site[]): boolean {
  return sites.some((site) => site.env === 'prod' && originOf(site.url) === origin)
}

/** 운영 화면과 임시 탭 안의 요청에는 개발 사이트의 승인을 쓰지 않는다. */
function isDevPage(pageUrl: string, siteId: string | null, sites: readonly Site[]): boolean {
  return siteId !== null && screenEnv(pageUrl, siteId, sites) !== 'prod'
}

export function decideCertificate(
  { url, pageUrl, fingerprint, isMainFrame }: CertificateProblem,
  siteId: string | null,
  sites: readonly Site[],
  approved: Pick<ReadonlySet<string>, 'has'>
): CertificateDecision {
  const site = certificateOwner(url, siteId, sites)
  if (site?.env !== 'dev' || isProdOrigin(originOf(url), sites)) return { kind: 'block' }
  if (!isMainFrame && !isDevPage(pageUrl, siteId, sites)) return { kind: 'block' }
  const key = JSON.stringify([site.id, originOf(url), fingerprint])
  if (approved.has(key)) return { kind: 'trust', key }
  return isMainFrame ? { kind: 'ask', site, key } : { kind: 'block' }
}

class SiteSessionGuard implements SessionGuard {
  private approved: ReadonlyMap<string, Approval> = new Map()
  /** 답을 기다리는 질문. 같은 질문이 겹치면 창을 하나만 띄운다. */
  private asking: ReadonlyMap<string, Promise<boolean>> = new Map()

  constructor(private readonly deps: SessionGuardDeps) {}

  protect(target: Session, siteId: string | null, quiet = false): void {
    const isMuted = (permission: string): boolean => quiet && permission === 'notifications'
    target.setPermissionCheckHandler(
      (_contents, permission, origin) =>
        !isMuted(permission) && this.decide(permission, origin, siteId) === 'allow'
    )
    target.setPermissionRequestHandler((contents, permission, callback, details) => {
      const media = 'mediaTypes' in details || 'securityOrigin' in details ? details : null
      const origin = originOf(media?.securityOrigin || details.requestingUrl) ?? ''
      const decided = isMuted(permission) ? 'deny' : this.decide(permission, origin, siteId)
      if (decided !== 'ask') return callback(decided === 'allow')
      void this.askMedia(origin, siteId, media?.mediaTypes ?? [], contents).then(callback)
    })
  }

  async trustCertificate(
    problem: CertificateProblem & { readonly error: string },
    siteId: string | null,
    contents: WebContents,
    mayAsk = true
  ): Promise<boolean> {
    const decide = (): CertificateDecision =>
      decideCertificate(problem, siteId, this.deps.sites(), this.approved)
    // 묻는 동안 화면이 닫힐 수 있으므로 먼저 읽는다.
    const { session } = contents
    const decided = decide()
    if (decided.kind === 'block') return false
    if (decided.kind === 'trust') return this.approve(decided.key, problem.url, session)
    if (!mayAsk) return false
    const { site, key } = decided
    const question = { ...problem, site }
    const agreed = await this.askOnce(key, () => this.deps.confirmCertificate(question, contents))
    // 묻는 동안 사이트 정보가 바뀌었을 수 있다.
    if (!agreed || decide().kind === 'block') return false
    return this.approve(key, problem.url, session)
  }

  sync(): void {
    const sites = this.deps.sites()
    const revoked = [...this.approved].filter(([, { origin }]) => isProdOrigin(origin, sites))
    if (revoked.length === 0) return
    const keys = new Set(revoked.map(([key]) => key))
    this.approved = new Map([...this.approved].filter(([key]) => !keys.has(key)))
    const used = new Set(revoked.flatMap(([, { sessions }]) => [...sessions]))
    used.forEach((session) => void session.closeAllConnections().catch(() => undefined))
  }

  private approve(key: string, url: string, session: Session): true {
    const sessions = new Set([...(this.approved.get(key)?.sessions ?? []), session])
    this.approved = new Map([...this.approved, [key, { origin: originOf(url) ?? '', sessions }]])
    return true
  }

  private site(siteId: string | null): Site | null {
    return this.deps.sites().find((site) => site.id === siteId) ?? null
  }

  private decide(permission: string, origin: string, siteId: string | null): PermissionDecision {
    return isPermissionAllowed(permission, origin, this.site(siteId))
  }

  private async askMedia(
    origin: string,
    siteId: string | null,
    kinds: readonly MediaKind[],
    contents: WebContents
  ): Promise<boolean> {
    const site = this.site(siteId)
    if (!site) return false
    const key = JSON.stringify(['media', siteId, origin, kinds])
    const agreed = await this.askOnce(key, () =>
      this.deps.confirmMedia({ site, origin, kinds }, contents)
    )
    return agreed && this.decide('media', origin, siteId) === 'ask'
  }

  /** 창을 띄우지 못하면 거부로 본다. */
  private askOnce(key: string, ask: () => Promise<boolean>): Promise<boolean> {
    const waiting = this.asking.get(key)
    if (waiting) return waiting
    const answer = ask()
      .catch(() => false)
      .finally(() => {
        this.asking = new Map([...this.asking].filter(([other]) => other !== key))
      })
    this.asking = new Map([...this.asking, [key, answer]])
    return answer
  }
}

export function createSessionGuard(deps: SessionGuardDeps): SessionGuard {
  return new SiteSessionGuard(deps)
}
