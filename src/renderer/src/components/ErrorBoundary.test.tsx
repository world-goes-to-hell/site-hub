// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

let container: HTMLElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  container = document.createElement('div')
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** 없는 기능을 부른 창. 화면에 붙은 뒤에 오류가 난다. */
function Broken() {
  useEffect(() => {
    throw new Error('is not a function')
  }, [])
  return <p>창</p>
}

it('한 부분에 오류가 나도 나머지 화면은 남고, 오류를 알린다', () => {
  const onError = vi.fn()
  act(() =>
    root.render(
      <>
        <nav>탭 줄</nav>
        <ErrorBoundary fallback={<b>대신</b>} onError={onError}>
          <Broken />
        </ErrorBoundary>
      </>
    )
  )
  expect(container.innerHTML).toBe('<nav>탭 줄</nav><b>대신</b>')
  expect(onError).toHaveBeenCalledOnce()
})
