import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { AppError, ErrorBoundary } from './components/ErrorBoundary'
import './styles-tokens.css'
import './styles.css'
import './styles-sidebar.css'
import './styles-home.css'
import './styles-overlay.css'
import './styles-account.css'
import './styles-import.css'
import './styles-settings.css'
import './styles-capture.css'
import './styles-downloads.css'
import './styles-notifications.css'

const container = document.getElementById('root')
if (!container) throw new Error('화면을 그릴 #root 요소가 없습니다.')

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary fallback={<AppError />}>
      <App />
    </ErrorBoundary>
  </StrictMode>
)
