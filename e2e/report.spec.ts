import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { startFixture, type Fixture } from './fixtures/server'
import { inSite, launchApp } from './helpers'

let fixture: Fixture
let userData: string
let app: ElectronApplication
let shell: Page

const url = (): string => `${fixture.url}/aaa/`

/** 사용자의 클립보드를 건드리지 않게 바꿔 놓는다. */
async function fakeClipboard(): Promise<void> {
  await app.evaluate(({ clipboard }) => {
    const seen = globalThis as { text?: string; image?: boolean }
    Object.assign(clipboard, {
      writeText: async (text: string) => void (seen.text = text),
      write: async () => void (seen.image = true)
    })
  })
}

const copied = (): Promise<{ text?: string; image?: boolean }> =>
  app.evaluate(() => {
    const { text, image } = globalThis as { text?: string; image?: boolean }
    return { text, image }
  })

test.beforeEach(async () => {
  fixture = await startFixture(0)
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const flags = { favorite: false, notify: false, autoOpen: false }
  const site = { id: 'a', name: 'ERP', url: url(), scope: '/aaa', project: 'ATLAS', env: 'dev' }
  await writeFile(
    join(userData, 'sites.json'),
    JSON.stringify([{ ...site, color: 'navy', order: 0, ...flags }])
  )
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('button', { name: '설정', exact: true })).toBeVisible()
  await shell.evaluate(() => window.hub.openSite('a'))
  await expect.poll(() => inSite(app, url(), 'document.readyState').catch(() => '')).toBe('complete')
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  await fixture.close()
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('화면의 오류와 실패한 요청을 가린 글로 만들고, 글과 그림을 따로 복사한다', async () => {
  // 닫은 서버의 포트로 보내 실패하는 요청을 만든다.
  const gone = await startFixture(0)
  await gone.close()
  await inSite(
    app,
    url(),
    `console.error('저장 실패 hong@example.co.kr'); fetch('${gone.url}/api?userId=hong').catch(() => 0)`
  )
  await fakeClipboard()

  await shell.getByRole('button', { name: '오류 제보' }).click()
  const dialog = shell.getByRole('dialog', { name: '오류 제보' })
  const text = dialog.getByLabel('제보 글')
  await expect(text).toBeFocused()
  await expect(text).toHaveValue(/사이트: ATLAS ERP \(개발\)/)
  await expect(text).toHaveValue(/- 저장 실패 \*\*\*/)
  await expect(text).toHaveValue(/ERR_CONNECTION_REFUSED GET .+\/api\?userId=\*\*\*/)
  await expect(text).not.toHaveValue(/hong/)

  // 커서는 증상을 적는 자리에 있다.
  await shell.keyboard.type('저장이 안 됩니다')
  await dialog.getByRole('button', { name: '글 복사' }).click()
  await expect(dialog.getByRole('status')).toHaveText('글을 복사했습니다.')
  expect((await copied()).text).toContain('증상: 저장이 안 됩니다')

  await dialog.getByRole('button', { name: '그림 복사' }).click()
  await expect(dialog.getByRole('status')).toHaveText('그림을 복사했습니다.')
  expect((await copied()).image).toBe(true)
  await expect(dialog).toBeVisible()

  // 고치면 복사한 것과 달라지므로 알림을 지운다.
  await shell.keyboard.press('Tab')
  await text.press('End')
  await text.type('!')
  await expect(dialog.getByRole('status')).toHaveCount(0)

  // 닫고 붙여넣은 뒤에 다시 누르면 쓰던 것이 그대로 있다.
  await dialog.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await shell.getByRole('button', { name: '오류 제보' }).click()
  await expect(text).toHaveValue(/증상: 저장이 안 됩니다/)
  await expect(dialog.getByRole('status')).toHaveText('작성하던 제보입니다.')
  await dialog.getByRole('button', { name: '새로 만들기' }).click()
  await expect(text).not.toHaveValue(/저장이 안 됩니다/)
  await expect(dialog.getByRole('status')).toHaveCount(0)

  // 다른 화면에서 누르면 고르기 전에는 이전 것을 복사하지 못한다.
  await dialog.getByRole('button', { name: '글 복사' }).click()
  await dialog.getByRole('button', { name: '닫기', exact: true }).click()
  await inSite(app, url(), "location.hash = '#other'")
  await expect
    .poll(() => shell.evaluate(async () => (await window.hub.getState()).tabs[0].url))
    .toContain('#other')
  await shell.getByRole('button', { name: '오류 제보' }).click()
  await expect(dialog.getByRole('alert')).toContainText('이전에 작성하던 제보')
  await expect(dialog.getByRole('button', { name: '글 복사' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: '그림 복사' })).toBeDisabled()
  await dialog.getByRole('button', { name: '이어 쓰기' }).click()
  await expect(dialog.getByRole('button', { name: '그림 복사' })).toBeEnabled()
})

test('열리지 않은 화면은 그림 없이 글을 만든다', async () => {
  const gone = await startFixture(0)
  await gone.close()
  await shell.evaluate((to) => window.hub.openSite('a', to), `${gone.url}/aaa/`)
  await expect
    .poll(() => shell.evaluate(async () => (await window.hub.getState()).tabs[0].loadError))
    .not.toBeNull()
  await shell.getByRole('button', { name: '오류 제보' }).click()
  const dialog = shell.getByRole('dialog', { name: '오류 제보' })
  await expect(dialog.getByLabel('제보 글')).toHaveValue(/ERR_CONNECTION_REFUSED/)
  await expect(dialog.getByRole('button', { name: '그림 복사' })).toHaveCount(0)
})
