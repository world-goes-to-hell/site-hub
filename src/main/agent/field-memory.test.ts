import { describe, expect, it } from 'vitest'
import { createFieldMemory } from './field-memory'
import { isProtected, type AXNode, type FrameNodes } from './page-reader'

const node = (id: number, flags: readonly string[] = [], value = 'Secret!Pw@9'): AXNode => ({
  nodeId: String(id),
  backendDOMNodeId: id,
  value: { value },
  properties: flags.map((name) => ({ name, value: { value: true } }))
})
const frame = (key: string, ...ax: AXNode[]): FrameNodes => ({ key, access: 'control', ax, clickable: new Map() })

describe('createFieldMemory', () => {
  it('한 번 비밀번호 칸이었으면 종류와 값이 바뀌어도 비밀번호 칸으로 본다', () => {
    const remember = createFieldMemory()
    remember([frame('f0', node(1, ['protected']), node(2))])
    const [next, other] = remember([frame('f0', node(1), node(2)), frame('f1', node(1))])
    expect(next.ax.map(isProtected)).toEqual([true, false])
    expect(other.ax.map(isProtected)).toEqual([false])
  })
})

describe('createFieldMemory: 바꿔 끼운 칸', () => {
  const secrets = ['Secret!Pw@99']

  it('비밀번호 칸이 있던 문서에서 저장한 비밀번호와 많이 겹치는 칸도 비밀번호 칸으로 본다', () => {
    const remember = createFieldMemory()
    remember([frame('f0', node(1, [], '••••'))], secrets)
    const [next] = remember([frame('f0', node(7, [], 'Secret!Pw@9'), node(8, [], '서울'))], secrets)
    expect(next.ax.map(isProtected)).toEqual([true, false])
    const [later] = remember([frame('f0', node(7, [], 'Se'))], secrets)
    expect(later.ax.map(isProtected)).toEqual([true])
  })

  it('별표를 넣은 검색칸은 기억하지 않는다', () => {
    const remember = createFieldMemory()
    remember([frame('f0', node(1, [], '*'))], secrets)
    expect(remember([frame('f0', node(1, [], '서울'))], secrets)[0].ax.map(isProtected)).toEqual([false])
  })
})
