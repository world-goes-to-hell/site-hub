const EXTENSIONS = {
  image: 'png jpg jpeg gif bmp webp svg ico tif tiff heic',
  pdf: 'pdf',
  document: 'doc docx hwp hwpx odt rtf',
  sheet: 'xls xlsx xlsm csv ods',
  slide: 'ppt pptx odp',
  archive: 'zip 7z rar gz tar egg alz',
  media: 'mp3 wav m4a mp4 mov avi mkv webm',
  app: 'exe msi bat cmd ps1 jar apk'
} as const

export type FileKind = keyof typeof EXTENSIONS | 'other'

const KINDS: ReadonlyMap<string, FileKind> = new Map(
  Object.entries(EXTENSIONS).flatMap(([kind, list]) =>
    list.split(' ').map((extension): [string, FileKind] => [extension, kind as FileKind])
  )
)

/** 파일 이름에서 아이콘의 종류와 그 안에 적을 확장자를 고른다. 적을 만한 확장자가 없으면 비운다. */
export function fileKind(name: string): { readonly kind: FileKind; readonly label: string } {
  const extension = /[^.]\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toLowerCase() ?? ''
  return { kind: KINDS.get(extension) ?? 'other', label: extension.toUpperCase() }
}
