import type { UpdatePhase } from '../../shared/ipc-shell'

export interface UpdateButton {
  readonly label: string
  /** null이면 누를 수 없다. */
  readonly action: 'check' | 'download' | 'install' | null
}

export function updateButton(phase: UpdatePhase): UpdateButton {
  if (phase === 'available') return { label: '내려받기', action: 'download' }
  if (phase === 'ready') return { label: '다시 시작해 설치', action: 'install' }
  const busy = phase === 'unconfigured' || phase === 'checking' || phase === 'downloading'
  return { label: '업데이트 확인', action: busy ? null : 'check' }
}
