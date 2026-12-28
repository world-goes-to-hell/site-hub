import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

// 개발 서버에서는 React 새로고침용 inline script가 필요하다. 빌드 결과의 CSP에는 영향이 없다.
function allowDevPreamble(): Plugin {
  return {
    name: 'site-hub:dev-csp',
    apply: 'serve',
    transformIndexHtml: (html) =>
      html.replace("default-src 'self';", "default-src 'self'; script-src 'self' 'unsafe-inline';")
  }
}

export default defineConfig({
  main: {},
  preload: {
    build: {
      rolldownOptions: {
        // sandbox의 preload는 다른 파일을 불러올 수 없다. 파일끼리 실행 코드를 함께 쓰지 않는다.
        input: {
          shell: resolve(__dirname, 'src/preload/shell.ts'),
          chat: resolve(__dirname, 'src/preload/chat.ts'),
          toast: resolve(__dirname, 'src/preload/toast.ts'),
          site: resolve(__dirname, 'src/preload/site/index.ts')
        }
      }
    }
  },
  renderer: {
    plugins: [react(), allowDevPreamble()],
    build: {
      rolldownOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          chat: resolve(__dirname, 'src/renderer/chat.html'),
          toast: resolve(__dirname, 'src/renderer/toast.html')
        }
      }
    }
  }
})
