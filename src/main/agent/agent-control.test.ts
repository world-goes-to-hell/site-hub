import { describe, expect, it, vi } from 'vitest'
import { createAgentControl, registerCommand } from './agent-control'

function setup(saved = false) {
  const close = vi.fn(async () => undefined)
  const start = vi.fn(async () => ({ close }))
  let enabled = false
  const service = {
    setEnabled: vi.fn((next: boolean) => {
      enabled = next
    }),
    status: () => ({ enabled, stopped: false, connections: 0 })
  }
  const save = vi.fn(async () => undefined)
  const control = createAgentControl({ service, saved: () => saved, save, start })
  return { control, start, close, service, save }
}

describe('createAgentControl', () => {
  it('켜 둔 설정이면 앱을 켤 때 연결을 받는다', async () => {
    const off = setup(false)
    await off.control.start()
    expect(off.start).not.toHaveBeenCalled()
    const on = setup(true)
    await on.control.start()
    expect(on.start).toHaveBeenCalledTimes(1)
    expect(on.control.status().enabled).toBe(true)
  })

  it('켜고 끄면 저장하고, 끄면 연결을 닫는다', async () => {
    const { control, close, save, start } = setup()
    expect(await control.set(true)).toMatchObject({ ok: true, value: { enabled: true } })
    await control.set(true)
    expect(start).toHaveBeenCalledTimes(1)
    expect(await control.set(false)).toMatchObject({ ok: true, value: { enabled: false } })
    expect(close).toHaveBeenCalledTimes(1)
    expect(save.mock.calls).toEqual([[true], [true], [false]])
  })

  it('연결을 만들지 못하면 켜지지 않고 이유를 알린다', async () => {
    const { control, start, save } = setup()
    start.mockRejectedValueOnce(new Error('x'))
    expect(await control.set(true)).toMatchObject({ ok: false })
    expect(control.status().enabled).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  it('앱을 끝낼 때 연결 파일을 지우고 설정은 남긴다', async () => {
    const { control, close, save } = setup(true)
    await control.start()
    await control.dispose()
    expect(close).toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })
})

describe('createAgentControl: 끄기', () => {
  it('연결을 닫지 못해도 끈 설정은 저장한다', async () => {
    const { control, close, save } = setup(true)
    await control.start()
    close.mockRejectedValueOnce(new Error('EBUSY'))
    await control.set(false)
    expect(save).toHaveBeenCalledWith(false)
    expect(control.status().enabled).toBe(false)
  })
})

describe('registerCommand', () => {
  it('빈칸이 있는 경로를 따옴표로 묶는다', () => {
    expect(registerCommand('C:\\a b\\Site.Hub.exe', 'C:\\a b\\x.js', 'C:\\u\\c.json')).toBe(
      'claude mcp add site-hub --scope user -e ELECTRON_RUN_AS_NODE=1 -- "C:\\a b\\Site.Hub.exe" "C:\\a b\\x.js" "C:\\u\\c.json"'
    )
  })
})
