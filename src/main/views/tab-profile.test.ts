import { beforeEach, describe, expect, test } from 'vitest'
import { createAccountSpaces, isAccountSpace, type AccountSpaces } from './tab-profile'

let spaces: AccountSpaces

beforeEach(() => {
  let count = 0
  spaces = createAccountSpaces(() => `n${++count}`)
})

const kim = { id: 'k', label: '김' }

describe('createAccountSpaces', () => {
  test('계정마다 같은 공간을 쓰고, 디스크에 남는 이름을 쓰지 않는다', () => {
    const first = spaces.open('a', kim)
    expect(spaces.open('a', kim)).toBe(first)
    expect(first.startsWith('persist:')).toBe(false)
    expect(isAccountSpace(first)).toBe(true)
    expect(spaces.profileOf(first)).toEqual({ accountId: 'k', label: '김' })
  })

  test('새로 로그인은 열 때마다 새 공간이고 채울 계정이 없다', () => {
    const first = spaces.open('a', null)
    expect(spaces.open('a', null)).not.toBe(first)
    expect(spaces.profileOf(first)).toEqual({ accountId: null, label: '새 로그인' })
  })

  test('탭의 id로 된 공간은 계정 공간이 아니다', () => {
    const id = '4f9d0c2e-1b7a-4c39-9f0a-1f2e3d4c5b6a'
    expect(isAccountSpace(id)).toBe(false)
    expect(spaces.profileOf(id)).toBeNull()
  })

  test('사이트의 공간을 돌려주며 잊는다', () => {
    const mine = spaces.open('a', kim)
    const other = spaces.open('b', kim)
    expect(spaces.takeSite('a')).toEqual([mine])
    expect(spaces.profileOf(mine)).toBeNull()
    expect(spaces.profileOf(other)).not.toBeNull()
  })
})

test('계정의 공간을 돌려주며 잊는다', () => {
  const spaces = createAccountSpaces()
  const mine = spaces.open('a', { id: 'k', label: '김' })
  const other = spaces.open('a', { id: 'l', label: '이' })
  expect(spaces.takeAccount('k')).toEqual([mine])
  expect(spaces.profileOf(mine)).toBeNull()
  expect(spaces.profileOf(other)).not.toBeNull()
})
