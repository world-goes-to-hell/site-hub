import { NEW_SITE_DEFAULTS, validateSiteInput } from '../../shared/site-rules'
import type { Env, IconColor, Result, Site, SiteInput } from '../../shared/types'
import { defaultScope } from '../../shared/url-match'

export interface SiteForm {
  readonly name: string
  readonly url: string
  readonly scope: string
  /** 사용자가 구분 경로를 직접 고쳤다. 주소를 바꿔도 덮어쓰지 않는다. */
  readonly scopeEdited: boolean
  /** 빈 값이면 그룹이 없는 공통 업무다. */
  readonly group: string
  readonly creatingGroup: boolean
  readonly env: Env
  readonly color: IconColor
  readonly favorite: boolean
  readonly autoOpen: boolean
  readonly notify: boolean
}

export function emptyForm(): SiteForm {
  return {
    ...NEW_SITE_DEFAULTS,
    name: '',
    url: '',
    scopeEdited: false,
    group: '',
    creatingGroup: false,
    env: 'common'
  }
}

/** 보고 있는 화면을 사이트로 등록할 때 미리 채우는 값. */
export interface SiteDraft {
  readonly name: string
  readonly url: string
}

export function draftForm({ name, url }: SiteDraft): SiteForm {
  return { ...withUrl(emptyForm(), url), name }
}

export function formOf(site: Site): SiteForm {
  const { name, url, scope, env, color, favorite, autoOpen, notify } = site
  const scopeEdited = scope !== defaultScope(url)
  const group = site.project ?? ''
  const flags = { favorite, autoOpen, notify, creatingGroup: false }
  return { name, url, scope, scopeEdited, group, env, color, ...flags }
}

export function withUrl(form: SiteForm, url: string): SiteForm {
  return { ...form, url, scope: form.scopeEdited ? form.scope : defaultScope(url) }
}

export function withScope(form: SiteForm, scope: string): SiteForm {
  return { ...form, scope, scopeEdited: scope.trim() !== '' }
}

export function toSiteInput(form: SiteForm): Result<SiteInput> {
  const { name, url, scope, env, color, favorite, autoOpen, notify } = form
  const project = form.group.trim() || null
  if (form.creatingGroup && project === null) {
    return { ok: false, reason: '새 그룹 이름을 입력하세요.' }
  }
  return validateSiteInput({ name, url, scope, project, env, color, favorite, autoOpen, notify })
}
