import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  // 앱 창과 시험 서버 포트가 겹치지 않도록 하나씩 실행한다.
  workers: 1,
  timeout: 30_000,
  reporter: 'list'
})
