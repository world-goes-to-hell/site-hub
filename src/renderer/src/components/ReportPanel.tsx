import { useId, useLayoutEffect, useRef } from 'react'

interface ReportPanelProps {
  readonly text: string
  readonly disabled: boolean
  onChange(text: string): void
  onCopy(): void
}

/** 사용자가 적을 자리. 창을 열면 여기에 커서를 둔다. */
const SYMPTOM = '증상: '
const LIMIT = 100_000

/** 오류 제보 글. 읽고 고친 뒤에 복사한다. */
export function ReportPanel({ text, disabled, onChange, onCopy }: ReportPanelProps) {
  const field = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const target = field.current
    const at = target?.value.indexOf(SYMPTOM) ?? -1
    if (at >= 0) target?.setSelectionRange(at + SYMPTOM.length, at + SYMPTOM.length)
  }, [])
  return (
    <div className="report-panel">
      <label htmlFor={id}>제보 글</label>
      <textarea
        id={id}
        ref={field}
        data-initial-focus
        value={text}
        maxLength={LIMIT}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
      />
      <p>
        검색 값, 토큰, 이메일, 전화번호는 가렸습니다. 남은 것이 있을 수 있으니 보내기 전에 읽어
        보세요.
      </p>
      <p>복사한 것은 하나만 남으니, 글을 붙여넣은 뒤에 그림을 복사하세요. 창을 닫아도 쓰던 내용은
        남습니다.</p>
      <button type="button" disabled={disabled || text.trim() === ''} onClick={onCopy}>
        글 복사
      </button>
    </div>
  )
}
