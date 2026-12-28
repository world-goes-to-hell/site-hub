import { defineConfig } from 'vitest/config'

const COVERED_DIRS = ['src/shared', 'src/main/store', 'src/main/autofill', 'src/preload/site']
const MINIMUM = { statements: 80, branches: 80, functions: 80, lines: 80 }

export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      include: COVERED_DIRS.map((dir) => `${dir}/**/*.ts`),
      // 합산하면 한 디렉터리의 부족분이 가려지므로 디렉터리마다 따로 검사한다.
      thresholds: Object.fromEntries(COVERED_DIRS.map((dir) => [`${dir}/**`, MINIMUM]))
    }
  }
})
