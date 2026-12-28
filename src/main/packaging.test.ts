import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const load = createRequire(__filename)
const CONFIG = join(ROOT, 'electron-builder.config.cjs')

interface BuilderConfig {
  readonly extends: string
  readonly publish: Readonly<Record<string, string>>
}

function config(url: string | undefined): BuilderConfig {
  vi.stubEnv('SITE_HUB_UPDATE_URL', url)
  delete load.cache[CONFIG]
  return load(CONFIG) as BuilderConfig
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('설치 파일 설정', () => {
  test('평소에는 공개 저장소의 GitHub Release에서 업데이트를 받는다', () => {
    const github = {
      provider: 'github',
      owner: 'world-goes-to-hell',
      repo: 'site-hub',
      releaseType: 'release'
    }
    expect(config(undefined).publish).toEqual(github)
    expect(config('  ').publish).toEqual(github)
  })

  test('시험용 주소를 주면 generic 방식으로 넣는다', () => {
    const made = config('http://localhost:8080/site-hub/')
    expect(made.publish).toEqual({ provider: 'generic', url: 'http://localhost:8080/site-hub/' })
    expect(made.extends).toBe('file:./electron-builder.yml')
  })

  test.each([
    'https://update.example.com/site-hub/',
    'HTTPS://update.example.com/',
    'http://localhost/',
    'http://127.0.0.1:8080/site-hub/'
  ])('%s는 받는다', (url) => {
    expect(config(url).publish).toEqual({ provider: 'generic', url })
  })

  // 설치 파일에 서명이 없어, 암호화하지 않은 주소에서는 누구나 다른 파일로 바꿔 넣을 수 있다.
  test.each([
    'localhost:8080',
    'https://',
    'https:update.example.com',
    'ftp://update.example.com/',
    'http://update.example.com/site-hub/',
    'http://localhost.example.com/',
    'http://localhost@example.com/',
    'http://127.0.0.1.example.com/',
    'http://127.0.0.10/'
  ])('%s는 이유를 알리고 빌드를 멈춘다', (url) => {
    expect(() => config(url)).toThrow(/SITE_HUB_UPDATE_URL.*https:\/\//)
  })

  test('업데이트 주소는 한곳에서만 정한다', () => {
    const yml = readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8')
    expect(yml).toMatch(/^publish: null$/m)
    expect(yml).not.toMatch(/https?:\/\//)
    expect(yml).toMatch(/^appId: io\.github\.worldgoestohell\.sitehub$/m)
  })

  test('아이콘에 Windows가 쓰는 크기가 모두 들어 있다', () => {
    const ico = readFileSync(join(ROOT, 'resources/icon.ico'))
    expect(ico.readUInt16LE(2)).toBe(1)
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, index) => {
      const width = ico.readUInt8(6 + index * 16)
      return width === 0 ? 256 : width
    })
    expect(sizes).toEqual([16, 24, 32, 48, 64, 128, 256])
  })
})
