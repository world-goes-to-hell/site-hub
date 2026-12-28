import { useEffect, useState } from 'react'
import { isTheme, type Theme } from '../../../shared/theme'

const FAILED = '화면 밝기를 저장하지 못했습니다. 다시 시도하세요.'
const NAMES: readonly (readonly [Theme, string])[] = [
  ['light', '밝게'],
  ['dark', '어둡게'],
  ['system', 'Windows 설정 따르기']
]

export function ThemeSetting() {
  const [theme, setTheme] = useState<Theme | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    window.hub.getTheme().then(
      (saved) => live && setTheme(saved),
      () => live && setFailure(FAILED)
    )
    return () => {
      live = false
    }
  }, [])
  const choose = (next: string): void => {
    if (!isTheme(next)) return
    setFailure(null)
    setTheme(next)
    window.hub.setTheme(next).catch(() => setFailure(FAILED))
  }
  return (
    <section className="setting">
      <h3>화면 밝기</h3>
      <p>어두운 화면을 지원하는 사이트에도 함께 적용됩니다.</p>
      <select
        aria-label="화면 밝기"
        value={theme ?? ''}
        disabled={theme === null}
        onChange={(event) => choose(event.target.value)}
      >
        {NAMES.map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
      {failure && <p role="alert">{failure}</p>}
    </section>
  )
}
