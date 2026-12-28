import { Component, type ReactNode } from 'react'

interface ErrorBoundaryProps {
  readonly children: ReactNode
  /** 오류가 난 자리에 대신 보여 줄 것. */
  readonly fallback: ReactNode
  onError?(): void
}

/** 한 부분의 오류로 앱 화면 전체가 사라지지 않게 막는다. React는 class로만 만들 수 있다. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { readonly failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true }
  }

  override componentDidCatch(): void {
    this.props.onError?.()
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/** 앱 화면을 그리지 못했을 때. 사이트 화면이 가리지 않는 맨 위에 놓는다. */
export function AppError() {
  return (
    <div className="app-error" role="alert">
      <p>앱 화면에 문제가 생겼습니다. 열어 둔 사이트는 그대로 있습니다.</p>
      <button type="button" className="primary" onClick={() => location.reload()}>
        화면 다시 불러오기
      </button>
    </div>
  )
}
