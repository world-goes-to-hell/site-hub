import { useId } from 'react'
import type { IconColor } from '../../../shared/types'
import { defaultScope } from '../../../shared/url-match'
import { ENV_ORDER } from '../home-model'
import { withScope, withUrl, type SiteForm } from '../site-form'
import { COLOR_NAME, ENV_NAME } from './labels'

interface FieldProps {
  readonly form: SiteForm
  onChange(form: SiteForm): void
}

const NEW_GROUP = 'new'
const EXISTING = 'group:'

export function GroupField({ form, groups, onChange }: FieldProps & { readonly groups: string[] }) {
  const id = useId()
  const selected = form.group ? `${EXISTING}${form.group}` : ''
  const select = (value: string): void => {
    const group = value.startsWith(EXISTING) ? value.slice(EXISTING.length) : ''
    onChange({ ...form, group, creatingGroup: value === NEW_GROUP })
  }
  return (
    <div className="field">
      <label htmlFor={id}>그룹</label>
      <select
        id={id}
        value={form.creatingGroup ? NEW_GROUP : selected}
        onChange={(event) => select(event.target.value)}
      >
        <option value="">없음 (공통 업무)</option>
        {groups.map((name) => (
          <option key={name} value={`${EXISTING}${name}`}>
            {name}
          </option>
        ))}
        <option value={NEW_GROUP}>새 그룹 만들기</option>
      </select>
      {form.creatingGroup && (
        <input
          autoFocus
          aria-label="새 그룹 이름"
          placeholder="새 그룹 이름"
          value={form.group}
          onChange={(event) => onChange({ ...form, group: event.target.value })}
        />
      )}
    </div>
  )
}

function ScopeField({ form, onChange }: FieldProps) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>구분 경로</label>
      <input
        id={id}
        spellCheck={false}
        placeholder={defaultScope(form.url)}
        title="같은 도메인 안에서 이 경로 아래의 화면만 이 사이트로 봅니다."
        value={form.scope}
        onChange={(event) => onChange(withScope(form, event.target.value))}
      />
    </div>
  )
}

export function EnvField({ form, onChange }: FieldProps) {
  return (
    <fieldset className="field">
      <legend>환경</legend>
      <div className="segments">
        {ENV_ORDER.map((env) => (
          <label key={env} className={`segment env-${env}`}>
            <input
              type="radio"
              name="env"
              checked={form.env === env}
              onChange={() => onChange({ ...form, env })}
            />
            {ENV_NAME[env]}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

const SWITCHES = [
  { key: 'autoOpen', label: '앱 시작 시 자동으로 열기' },
  { key: 'notify', label: '알림 받기' }
] as const

function SwitchFields({ form, onChange }: FieldProps) {
  return SWITCHES.map(({ key, label }) => (
    <label key={key} className="switch-row">
      {label}
      <input
        type="checkbox"
        role="switch"
        checked={form[key]}
        onChange={(event) => onChange({ ...form, [key]: event.target.checked })}
      />
    </label>
  ))
}

function ColorField({ form, onChange }: FieldProps) {
  return (
    <fieldset className="color-row">
      <legend>아이콘</legend>
      {(Object.keys(COLOR_NAME) as IconColor[]).map((color) => (
        <input
          key={color}
          type="radio"
          name="color"
          className={`swatch color-${color}`}
          aria-label={COLOR_NAME[color]}
          title={COLOR_NAME[color]}
          checked={form.color === color}
          onChange={() => onChange({ ...form, color })}
        />
      ))}
    </fieldset>
  )
}

export function SiteFields({ form, groups, onChange }: FieldProps & { readonly groups: string[] }) {
  const id = useId()
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-name`}>이름</label>
        <input
          id={`${id}-name`}
          data-initial-focus
          value={form.name}
          onChange={(event) => onChange({ ...form, name: event.target.value })}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-url`}>주소</label>
        <input
          id={`${id}-url`}
          inputMode="url"
          spellCheck={false}
          placeholder="https://"
          value={form.url}
          onChange={(event) => onChange(withUrl(form, event.target.value))}
        />
      </div>
      <div className="field-pair">
        <GroupField form={form} groups={groups} onChange={onChange} />
        <ScopeField form={form} onChange={onChange} />
      </div>
      <EnvField form={form} onChange={onChange} />
      <SwitchFields form={form} onChange={onChange} />
      <ColorField form={form} onChange={onChange} />
    </>
  )
}
