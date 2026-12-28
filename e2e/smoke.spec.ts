import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './helpers'

test('앱 창이 뜨고 제목이 Site.Hub다', async () => {
  const app = await launchApp(await mkdtemp(join(tmpdir(), 'hub-')))
  const win = await app.firstWindow()
  await expect(win).toHaveTitle('Site.Hub')
  await app.close()
})
