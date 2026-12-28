import { clipboard, ClipboardItem } from 'electron'
import type { SecretClipboard } from './clipboard-guard'

/** Windows의 클립보드 기록(Win+V), 클라우드 클립보드, 감시 프로그램이 건너뛰게 하는 형식. */
const EXCLUDE_FORMATS = [
  'ExcludeClipboardContentFromMonitorProcessing',
  'CanIncludeInClipboardHistory',
  'CanUploadToCloudClipboard'
]

/** 글자와 표시를 한 번에 써야 표시 없이 잠깐이라도 남지 않는다. 표시의 값은 DWORD 0이다. */
function secretItem(text: string): ClipboardItem {
  const marks = EXCLUDE_FORMATS.map((name) => [
    `electron application/osclipboard;format="${name}"`,
    new Blob([new Uint8Array(4)])
  ])
  return new ClipboardItem({ 'text/plain': text, ...Object.fromEntries(marks) })
}

export const systemClipboard: SecretClipboard & { writeText(text: string): Promise<void> } = {
  writeSecret: (text) => clipboard.write([secretItem(text)]),
  writeText: (text) => clipboard.writeText(text),
  readText: () => clipboard.readText(),
  clear: () => clipboard.clear()
}
