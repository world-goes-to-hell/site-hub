import type { Site } from '../../shared/types'
import { isProtected, type FrameNodes } from './page-reader'

/** 로그인 화면이면 다음에 할 일을 알려 준다. */
export function loginNote(
  nodes: readonly FrameNodes[],
  env: Site['env'],
  hasAccount: boolean
): string | null {
  const fields = nodes.flatMap(({ ax }) => ax.filter((node) => !node.ignored && isProtected(node)))
  if (fields.length === 0) return null
  if (env !== 'dev') return '로그인 화면입니다. 운영에서는 사용자가 AI 창에서 직접 로그인해야 합니다.'
  if (fields.some(({ value }) => String(value?.value ?? '') !== '')) {
    return '로그인 화면입니다. 저장한 계정을 채웠으니 로그인 버튼을 누르세요.'
  }
  return hasAccount
    ? '로그인 화면입니다. 저장한 계정이 아직 채워지지 않았습니다. read로 다시 확인하세요.'
    : '로그인 화면이지만 채울 계정이 없습니다. 사용자에게 AI 창에서 직접 로그인해 달라고 하세요.'
}
