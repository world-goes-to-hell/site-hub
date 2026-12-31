import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_ALERTS } from '../../shared/alerts'
import { createSettingsStore } from './settings-store'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hub-settings-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('createSettingsStore', () => {
  it('파일이 없으면 빠른 채팅은 사용 안 함이다', async () => {
    expect((await createSettingsStore(dir)).chatSiteId()).toBeNull()
  })

  it('고른 사이트를 저장하고 다시 읽는다', async () => {
    const store = await createSettingsStore(dir)
    await store.setChatSite('a')
    expect((await createSettingsStore(dir)).chatSiteId()).toBe('a')
    await store.setChatSite(null)
    expect((await createSettingsStore(dir)).chatSiteId()).toBeNull()
  })

  it('창 크기를 저장해도 고른 사이트를 지킨다', async () => {
    const store = await createSettingsStore(dir)
    expect(store.chatSize()).toBeNull()
    await Promise.all([store.setChatSite('a'), store.setChatSize({ width: 500, height: 600 })])
    const again = await createSettingsStore(dir)
    expect([again.chatSiteId(), again.chatSize()]).toEqual(['a', { width: 500, height: 600 }])
  })

  it('버튼 자리를 저장하고, 잘못된 자리는 버린다', async () => {
    const store = await createSettingsStore(dir)
    expect(store.chatSpot()).toBeNull()
    await store.setChatSpot({ x: 0.25, y: 1 })
    expect((await createSettingsStore(dir)).chatSpot()).toEqual({ x: 0.25, y: 1 })
    const wrong = { chatSiteId: 'a', chatSpot: { x: 5, y: 0 } }
    await writeFile(join(dir, 'settings.json'), JSON.stringify(wrong))
    const again = await createSettingsStore(dir)
    expect([again.chatSiteId(), again.chatSpot()]).toEqual(['a', null])
  })

  it('알림 설정을 저장하고, 예전 파일은 기본값으로 읽는다', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ chatSiteId: 'a' }))
    const store = await createSettingsStore(dir)
    expect([store.alerts(), store.isTrayTold()]).toEqual([DEFAULT_ALERTS, false])
    const alerts = { ...DEFAULT_ALERTS, showBody: false, seconds: 0 }
    await Promise.all([store.setAlerts(alerts), store.setTrayTold()])
    const again = await createSettingsStore(dir)
    expect([again.alerts(), again.isTrayTold(), again.chatSiteId()]).toEqual([alerts, true, 'a'])
  })

  it('사이트마다 배율을 저장하고, 100%로 되돌리면 지운다', async () => {
    const store = await createSettingsStore(dir)
    expect(store.zoomOf('a')).toBeNull()
    await Promise.all([store.setZoom('a', 1.25), store.setZoom('b', 0.9), store.setZoom('b', 1)])
    const again = await createSettingsStore(dir)
    expect([again.zoomOf('a'), again.zoomOf('b'), again.zoomOf('toString')]).toEqual([1.25, null, null])
  })

  it.each([
    ['크기가 없는 예전 파일', {}],
    ['잘못된 크기', { chatSize: { width: -1, height: 'x' } }]
  ])('%s: 사이트만 읽는다', async (_name, extra) => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ chatSiteId: 'a', ...extra }))
    const store = await createSettingsStore(dir)
    expect([store.chatSiteId(), store.chatSize()]).toEqual(['a', null])
  })

  it('화면 밝기를 기억하고, 모르는 값이면 밝게 시작한다', async () => {
    const store = await createSettingsStore(dir)
    expect(store.theme()).toBe('light')
    await store.setTheme('dark')
    expect((await createSettingsStore(dir)).theme()).toBe('dark')
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ chatSiteId: null, theme: 'pink' }))
    expect((await createSettingsStore(dir)).theme()).toBe('light')
  })

  it('AI 조작은 꺼진 채로 시작하고, 켜면 기억한다', async () => {
    const store = await createSettingsStore(dir)
    expect(store.agentControl()).toBe(false)
    await store.setAgentControl(true)
    expect((await createSettingsStore(dir)).agentControl()).toBe(true)
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ chatSiteId: null, agentControl: 'yes' }))
    expect((await createSettingsStore(dir)).agentControl()).toBe(false)
  })

  it('손상된 파일은 보존하고 기본값으로 시작한다', async () => {
    await writeFile(join(dir, 'settings.json'), '{broken')
    expect((await createSettingsStore(dir)).chatSiteId()).toBeNull()
    expect(await readFile(join(dir, 'settings.json.bak'), 'utf8')).toBe('{broken')
  })
})
