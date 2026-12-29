import { useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react'
import type { NavigateAction, TabState } from '../../../shared/ipc-shell'
import { useShortcut } from '../hooks'
import { Icon, type IconName } from './icons'
import { EnvBadge } from './labels'
import type { PopupPosition } from './PopupMenu'

interface AddressBarProps {
  /** null이면 홈이다. */
  readonly tab: TabState | null
  /** 새 탭을 보는 동안의 값. 바뀔 때마다 주소 입력칸에 초점을 준다. 새 탭이 아니면 null. */
  readonly focusKey: number | null
  onNavigate(action: NavigateAction): void
  onHome(): void
  /** 고쳐서 입력한 주소나 검색어. */
  onSubmit(text: string): void
  /** 보고 있는 화면을 사이트로 등록한다. 등록할 수 없거나 이미 등록했으면 null이고 버튼이 없다. */
  readonly onRegister: (() => void) | null
  /** 보고 있는 화면의 바로 가기. 저장할 수 없는 화면이면 null이고 버튼이 없다. */
  readonly screen: { readonly saved: boolean; show(): void } | null
  /** 개발 화면에서 같은 곳을 운영에서 연다. 운영 사이트가 없으면 null이고 버튼이 없다. */
  readonly onOpenProd: ((position: PopupPosition) => void) | null
  /** 계정을 저장할 수 없는 화면이면 null이고 버튼이 없다. */
  readonly accounts: { readonly open: boolean; show(): void } | null
  /** 옆에 놓을 화면이 없으면 null이고 버튼이 없다. */
  readonly split: { readonly active: boolean; toggle(position: PopupPosition): void } | null
  /** 보고 있는 사이트 화면을 캡처한다. */
  onCapture(): void
  /** 보고 있는 화면의 오류 제보 글과 캡처를 함께 연다. */
  onReport(): void
}

interface ToolButtonProps {
  readonly icon: IconName
  readonly label: string
  readonly disabled: boolean
  onClick(): void
}

function ToolButton({ icon, label, disabled, onClick }: ToolButtonProps) {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  )
}

/** 주소 앞에 붙는 표시. */
function AddressMarks({ tab }: { readonly tab: TabState | null }) {
  if (!tab) return <Icon name="search" />
  return (
    <>
      {tab.siteId === null && tab.screenEnv === 'common' ? (
        <span className="env-badge env-common">임시 탭</span>
      ) : (
        <EnvBadge env={tab.screenEnv} />
      )}
      {tab.insecure && <span className="insecure">암호화되지 않음</span>}
    </>
  )
}

/** 누르면 전체를 고른다. 고치는 동안(draft)에는 화면 주소가 바뀌어도 덮어쓰지 않는다. */
function useAddressDraft(url: string) {
  const [draft, setDraft] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  useShortcut((name) => {
    if (name !== 'focus-address') return
    ref.current?.focus()
    // 이미 초점이 있어도 전체를 다시 고른다.
    ref.current?.select()
  })
  const inputProps = {
    ref,
    value: draft ?? url,
    onChange: (event: FormEvent<HTMLInputElement>) => setDraft(event.currentTarget.value),
    onFocus: () => ref.current?.select(),
    onBlur: () => setDraft(null),
    onMouseDown: (event: MouseEvent) => {
      if (document.activeElement === ref.current) return
      // 그대로 두면 마우스를 뗄 때 선택이 풀린다.
      event.preventDefault()
      ref.current?.focus()
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setDraft(null)
      requestAnimationFrame(() => ref.current?.select())
    }
  }
  /** 입력을 마친다. 초점을 빼야 다음에 누를 때 다시 전체가 선택된다. */
  const finish = (): void => {
    setDraft(null)
    ref.current?.blur()
  }
  return { draft, finish, inputProps }
}

type CurrentAddressProps = Pick<AddressBarProps, 'tab' | 'onNavigate' | 'onSubmit' | 'onRegister'> & {
  readonly focus: boolean
}

function CurrentAddress(props: CurrentAddressProps) {
  const { tab, focus, onNavigate, onSubmit, onRegister } = props
  const { draft, finish, inputProps } = useAddressDraft(tab?.url ?? '')
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    // 고치지 않은 주소는 새로고침이다. 다시 열면 임시 탭이 하나 더 생긴다.
    if (draft === null) return tab ? onNavigate('reload') : undefined
    finish()
    if (draft.trim()) onSubmit(draft)
  }
  return (
    <form className="address" data-loading={tab?.loading ?? false} onSubmit={submit}>
      <AddressMarks tab={tab} />
      <input
        {...inputProps}
        autoFocus={focus}
        aria-label={tab ? '현재 주소' : '사이트 검색 또는 주소 입력'}
        placeholder="사이트 이름, 검색어 또는 주소 입력  Ctrl+K"
        title={tab?.url}
        autoComplete="off"
        spellCheck={false}
      />
      {tab && tab.zoom !== 100 && (
        <button
          type="button"
          className="zoom-chip"
          title="누르면 100%로 되돌립니다  Ctrl+0"
          aria-label={`화면 배율 ${tab.zoom}%, 100%로 되돌리기`}
          onClick={() => onNavigate('zoom-reset')}
        >
          {tab.zoom}%
        </button>
      )}
      {onRegister && (
        <button
          type="button"
          className="register-chip"
          title="왼쪽 목록에 추가합니다  Ctrl+D"
          onClick={onRegister}
        >
          <Icon name="plus" />
          사이트로 등록
        </button>
      )}
    </form>
  )
}

function AccountButton({ open, show }: NonNullable<AddressBarProps['accounts']>) {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label="계정 관리"
      title="계정 관리"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={show}
    >
      <Icon name="key" />
    </button>
  )
}

function ScreenButton({ saved, show }: NonNullable<AddressBarProps['screen']>) {
  const label = saved ? '화면 바로 가기 수정' : '이 화면을 바로 가기로 저장'
  return (
    <button
      type="button"
      className="icon-button screen-button"
      aria-label={label}
      title={`${label} (Ctrl+D)`}
      aria-haspopup="dialog"
      data-saved={saved}
      onClick={show}
    >
      <Icon name="star" />
    </button>
  )
}

function SplitButton({ active, toggle }: NonNullable<AddressBarProps['split']>) {
  const label = active ? '나란히 보기 끝내기' : '나란히 보기'
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={(event) => {
        const { right, bottom } = event.currentTarget.getBoundingClientRect()
        toggle({ x: right, y: bottom + 4 })
      }}
    >
      <Icon name="split" />
    </button>
  )
}

export function AddressBar(props: AddressBarProps) {
  const { tab, focusKey, accounts, split, onCapture, onNavigate, onHome } = props
  const { onSubmit, onRegister, onOpenProd, screen, onReport } = props
  return (
    <div className="toolbar" role="toolbar" aria-label="이동">
      <div className="tools">
        <ToolButton
          icon="back"
          label="뒤로"
          disabled={!tab?.canGoBack}
          onClick={() => onNavigate('back')}
        />
        <ToolButton
          icon="forward"
          label="앞으로"
          disabled={!tab?.canGoForward}
          onClick={() => onNavigate('forward')}
        />
        <ToolButton
          icon="reload"
          label="새로고침"
          disabled={!tab}
          onClick={() => onNavigate('reload')}
        />
        <ToolButton
          icon="home"
          label={tab?.siteId ? '이 사이트의 첫 화면으로 이동' : '홈으로 이동'}
          disabled={!tab}
          onClick={onHome}
        />
      </div>
      {/* 탭을 바꾸면 고치던 주소를 버린다. */}
      <CurrentAddress
        key={tab?.id ?? (focusKey === null ? 'home' : `new-${focusKey}`)}
        tab={tab}
        focus={focusKey !== null}
        onNavigate={onNavigate}
        onSubmit={onSubmit}
        onRegister={onRegister}
      />
      {tab && (
        <div className="tool-right">
          {onOpenProd && (
            <button
              type="button"
              className="register-chip"
              title="보던 화면을 운영에서 엽니다"
              onClick={(event) => {
                const { left, bottom } = event.currentTarget.getBoundingClientRect()
                onOpenProd({ x: left, y: bottom + 4 })
              }}
            >
              운영에서 열기
            </button>
          )}
          {screen && <ScreenButton {...screen} />}
          <button
            type="button"
            className="icon-button"
            aria-label="화면 캡처"
            title="화면 캡처 (Ctrl+Shift+S)"
            disabled={tab.loadError !== null}
            onClick={onCapture}
          >
            <Icon name="capture" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="오류 제보"
            title="오류 제보: 화면 캡처와 오류 내용을 함께 만듭니다"
            onClick={onReport}
          >
            <Icon name="report" />
          </button>
          {split && <SplitButton {...split} />}
          {accounts && <AccountButton {...accounts} />}
        </div>
      )}
    </div>
  )
}
