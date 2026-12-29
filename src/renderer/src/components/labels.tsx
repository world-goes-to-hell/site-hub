import { createContext, useContext, useState } from 'react'
import type { Env, IconColor, Site } from '../../../shared/types'
import { webOriginOf } from '../../../shared/web-account'
import { siteLabel } from '../home-model'

export const ENV_NAME: Record<Env, string> = { dev: '개발', prod: '운영', common: '공통' }

export const COLOR_NAME: Record<IconColor, string> = {
  navy: '남색',
  blue: '파랑',
  teal: '청록',
  green: '초록',
  orange: '주황',
  purple: '보라',
  red: '빨강',
  gray: '회색'
}

/** 글자만으로 사이트를 가리키는 이름. 개발과 운영은 이름이 같은 경우가 많아 환경까지 넣는다. */
export function siteFullName(site: Site): string {
  const label = siteLabel(site)
  const plain = site.project === null && site.env === 'common'
  return plain ? label : `${label} (${ENV_NAME[site.env]})`
}

/** 환경은 언제나 색과 글자로 함께 보여 준다. */
export function EnvBadge({ env }: { readonly env: Env }) {
  return <span className={`env-badge env-${env}`}>{ENV_NAME[env]}</span>
}

/** 사이트 id마다의 아이콘(data URL). */
export const SiteIconsContext = createContext<Readonly<Record<string, string>>>({})

/** 사이트의 아이콘. 아직 받지 못했거나 그릴 수 없으면 이름 첫 글자를 색 위에 보여 준다. */
export function SiteIcon({ site }: { readonly site: Site }) {
  const [letter = ''] = site.name
  const icon = useContext(SiteIconsContext)[site.id]
  const [broken, setBroken] = useState<string | null>(null)
  if (icon && icon !== broken) {
    return <img className="site-icon favicon" src={icon} alt="" onError={() => setBroken(icon)} />
  }
  return (
    <span className={`site-icon color-${site.color}`} aria-hidden="true">
      {letter.toUpperCase()}
    </span>
  )
}

/** 수정하거나 삭제할 사이트가 어느 것인지 보여 준다. */
export function SiteTarget({ site }: { readonly site: Site }) {
  return (
    <div className="site-target" role="group" aria-label="대상 사이트">
      {webOriginOf(site.id) === null && <EnvBadge env={site.env} />}
      <div>
        <strong>{siteLabel(site)}</strong>
        <span>{site.url}</span>
      </div>
    </div>
  )
}

/** 다른 계정으로 연 탭은 이름 뒤에 계정을 붙여 내 탭과 가린다. */
export const withAccount = (name: string, account: string | undefined): string =>
  account === undefined ? name : `${name} · ${account}`
