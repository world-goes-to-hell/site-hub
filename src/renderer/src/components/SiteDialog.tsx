import { useState } from 'react'
import { isOriginChange } from '../../../shared/site-rules'
import type { Result, Site, SiteInput } from '../../../shared/types'
import { draftForm, emptyForm, formOf, toSiteInput, type SiteDraft, type SiteForm } from '../site-form'
import { SiteTarget } from './labels'
import { ModalDialog } from './ModalDialog'
import { OriginChangeDialog } from './OriginChangeDialog'
import { SiteFields } from './SiteFields'

interface SiteDialogProps {
  /** null이면 새 사이트를 추가한다. */
  readonly site: Site | null
  readonly draft?: SiteDraft
  readonly groups: string[]
  onClose(): void
  /** 새 사이트를 추가할 때만 쓴다. */
  onImport(): void
}

/** 확인하지 못하면 계정이 있는 것으로 보고 묻는다. */
function mayHaveAccounts(siteId: string): Promise<boolean> {
  return window.hub.hasAccounts(siteId).catch(() => true)
}

async function needsAccountChoice(site: Site | null, input: SiteInput): Promise<boolean> {
  return site !== null && isOriginChange(site.url, input.url) && (await mayHaveAccounts(site.id))
}

function send(site: Site | null, input: SiteInput, keepAccounts: boolean): Promise<Result<Site>> {
  return site
    ? window.hub.updateSite(site.id, input, { keepAccounts })
    : window.hub.createSite(input)
}

function useSaveSite(site: Site | null, onSaved: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 계정을 어떻게 할지 묻는 중인 입력. */
  const [asking, setAsking] = useState<SiteInput | null>(null)

  const save = async (input: SiteInput, keepAccounts?: boolean): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      if (keepAccounts === undefined && (await needsAccountChoice(site, input))) {
        setAsking(input)
        return
      }
      const saved = await send(site, input, keepAccounts ?? false)
      if (saved.ok) return onSaved()
      setError(saved.reason)
      setAsking(null)
    } catch {
      setError('사이트를 저장하지 못했습니다. 다시 시도하세요.')
      setAsking(null)
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, asking, setAsking, save }
}

interface FooterProps {
  readonly busy: boolean
  /** null이면 가져오기를 보여 주지 않는다. */
  readonly onImport: (() => void) | null
  onCancel(): void
}

function Footer({ busy, onImport, onCancel }: FooterProps) {
  return (
    <>
      {onImport && (
        <button type="button" className="footer-link" disabled={busy} onClick={onImport}>
          Chrome 북마크에서 가져오기
        </button>
      )}
      <button type="button" disabled={busy} onClick={onCancel}>
        취소
      </button>
      <button type="submit" className="primary" disabled={busy}>
        저장
      </button>
    </>
  )
}

function initialForm(site: Site | null, draft: SiteDraft | undefined): SiteForm {
  if (site) return formOf(site)
  return draft ? draftForm(draft) : emptyForm()
}

export function SiteDialog({ site, draft, groups, onClose, onImport }: SiteDialogProps) {
  const [form, setForm] = useState(() => initialForm(site, draft))
  const { busy, error, setError, asking, setAsking, save } = useSaveSite(site, onClose)
  const submit = (): void => {
    const input = toSiteInput(form)
    if (input.ok) void save(input.value)
    else setError(input.reason)
  }
  const footer = <Footer busy={busy} onImport={site ? null : onImport} onCancel={onClose} />
  return (
    <>
      <ModalDialog
        title={site ? '사이트 수정' : '사이트 추가'}
        busy={busy}
        error={error}
        footer={footer}
        onClose={onClose}
        onSubmit={submit}
      >
        {site && <SiteTarget site={site} />}
        <SiteFields form={form} groups={groups} onChange={setForm} />
      </ModalDialog>
      {site && asking && (
        <OriginChangeDialog
          before={site.url}
          after={asking.url}
          busy={busy}
          onCancel={() => setAsking(null)}
          onConfirm={(keepAccounts) => void save(asking, keepAccounts)}
        />
      )}
    </>
  )
}
