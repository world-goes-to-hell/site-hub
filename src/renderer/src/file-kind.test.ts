import { expect, test } from 'vitest'
import { fileKind } from './file-kind'

test('확장자로 종류를 고르고, 대소문자는 가리지 않는다', () => {
  const kinds = ['a.JPG', 'a.pdf', 'a.hwpx', 'a.xlsx', 'a.pptx', 'a.zip', 'a.mp4', 'a.exe']
  expect(kinds.map((name) => fileKind(name).kind)).toEqual([
    'image',
    'pdf',
    'document',
    'sheet',
    'slide',
    'archive',
    'media',
    'app'
  ])
})

test('마지막 확장자를 대문자로 보여 준다', () => {
  expect(fileKind('Clipboard - 12월 30, 2026 9_29.png').label).toBe('PNG')
  expect(fileKind('backup.tar.gz').label).toBe('GZ')
})

test('모르는 형식도 확장자를 보여 주고, 확장자가 없거나 길면 비운다', () => {
  expect(fileKind('도면.dwg')).toEqual({ kind: 'other', label: 'DWG' })
  for (const name of ['README', '.gitignore', '이름.', 'a.verylong', '2026.12월 보고서']) {
    expect(fileKind(name)).toEqual({ kind: 'other', label: '' })
  }
})
