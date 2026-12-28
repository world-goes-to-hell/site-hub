import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createIconStore } from './icon-store'

let dir: string
const ICON = 'data:image/png;base64,AAAA'

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'hub-icons-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const site = (id: string, url = `https://${id}.example.com/main`) => ({ id, url })

describe('createIconStore', () => {
  it('저장한 그림을 다시 읽는다', async () => {
    const store = await createIconStore(dir)
    expect(store.iconsFor([site('a')])).toEqual({})
    expect(await store.set(site('a'), ICON, ['a'])).toBe(true)
    expect((await createIconStore(dir)).iconsFor([site('a')])).toEqual({ a: ICON })
  })

  it('같은 그림이면 바뀌지 않았다고 알린다', async () => {
    const store = await createIconStore(dir)
    await store.set(site('a'), ICON, ['a'])
    expect(await store.set(site('a'), ICON, ['a'])).toBe(false)
  })

  it('사이트를 다른 서버로 옮기면 옛 그림을 쓰지 않는다', async () => {
    const store = await createIconStore(dir)
    await store.set(site('a'), ICON, ['a'])
    expect(store.iconsFor([site('a', 'https://other.example.com/')])).toEqual({})
    expect(store.iconsFor([site('a', 'https://a.example.com/other')])).toEqual({ a: ICON })
  })

  it('없어진 사이트의 그림은 버린다', async () => {
    const store = await createIconStore(dir)
    await store.set(site('old'), ICON, ['old'])
    await store.set(site('a'), ICON, ['a'])
    expect(store.iconsFor([site('old'), site('a')])).toEqual({ a: ICON })
  })

  it('그림이 아닌 값이 든 파일은 버리고 시작한다', async () => {
    const bad = { a: { origin: 'https://a.example.com', icon: 'https://evil.example/x.png' } }
    await writeFile(join(dir, 'icons.json'), JSON.stringify(bad))
    expect((await createIconStore(dir)).iconsFor([site('a')])).toEqual({})
  })
})
