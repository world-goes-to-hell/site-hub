// 가짜 Chrome 프로필. 시험은 실제 사용자 프로필을 절대 읽지 않는다.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

type Node =
  | { readonly type: 'url'; readonly name: string; readonly url: string }
  | { readonly type: 'folder'; readonly name: string; readonly children: readonly Node[] }

export const link = (name: string, url: string): Node => ({ type: 'url', name, url })
export const folder = (name: string, ...children: Node[]): Node => ({
  type: 'folder',
  name,
  children
})

/** localAppData 아래에 Default 프로필의 북마크 파일을 만든다. */
export async function writeBookmarks(localAppData: string, ...children: Node[]): Promise<void> {
  const profile = join(localAppData, 'Google', 'Chrome', 'User Data', 'Default')
  await mkdir(profile, { recursive: true })
  const roots = { bookmark_bar: folder('북마크바', ...children) }
  await writeFile(join(profile, 'Bookmarks'), JSON.stringify({ roots, version: 1 }))
}
