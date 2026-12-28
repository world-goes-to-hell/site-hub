import { describe, expect, test } from 'vitest'
import { updateButton } from './update-model'

describe('업데이트 버튼', () => {
  test.each(['idle', 'latest', 'failed'] as const)('%s에서는 확인할 수 있다', (phase) => {
    expect(updateButton(phase)).toEqual({ label: '업데이트 확인', action: 'check' })
  })

  test.each(['unconfigured', 'checking', 'downloading'] as const)(
    '%s에서는 누를 수 없다',
    (phase) => {
      expect(updateButton(phase)).toEqual({ label: '업데이트 확인', action: null })
    }
  )

  test('내려받았으면 설치 버튼이 된다', () => {
    expect(updateButton('ready')).toEqual({ label: '다시 시작해 설치', action: 'install' })
  })
})
