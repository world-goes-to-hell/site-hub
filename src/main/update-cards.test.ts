import { expect, it, vi } from 'vitest'
import { createUpdateCards } from './update-cards'

function setup(answer: boolean) {
  const ask = vi.fn(async () => answer)
  const tell = vi.fn()
  const confirmRestart = vi.fn(async () => true)
  return { ask, tell, confirmRestart, cards: createUpdateCards({ alerts: () => ({ ask, tell }), confirmRestart }) }
}

it('카드를 누르면 받기 시작했다고 알리고, 닫으면 아무것도 하지 않는다', async () => {
  const yes = setup(true)
  expect(await yes.cards.confirmDownload('0.4.0')).toBe(true)
  expect(yes.ask).toHaveBeenCalledWith('새 버전 0.4.0이 있습니다', expect.any(String))
  expect(yes.tell).toHaveBeenCalledOnce()
  const no = setup(false)
  expect(await no.cards.confirmDownload('0.4.0')).toBe(false)
  expect(no.tell).not.toHaveBeenCalled()
})

it('설치 카드를 누르면 다시 시작하기 전에 한 번 더 묻는다', async () => {
  const yes = setup(true)
  yes.confirmRestart.mockResolvedValue(false)
  expect(await yes.cards.confirmRestart('0.4.0')).toBe(false)
  expect(yes.confirmRestart).toHaveBeenCalledWith('0.4.0')
  const no = setup(false)
  expect(await no.cards.confirmRestart('0.4.0')).toBe(false)
  expect(no.confirmRestart).not.toHaveBeenCalled()
})

it('받지 못했을 때 카드를 누르면 다시 받는다', async () => {
  const retry = vi.fn()
  setup(false).cards.downloadFailed(retry)
  await Promise.resolve()
  expect(retry).not.toHaveBeenCalled()
  setup(true).cards.downloadFailed(retry)
  await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce())
})
