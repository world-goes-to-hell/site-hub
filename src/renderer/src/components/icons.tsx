import type { ReactNode } from 'react'
import symbol from '../assets/app-symbol.svg'

const PATHS = {
  home: <path d="M3.5 9.2 10 3.5l6.5 5.7M5 8.2v8.3h3.6v-4.7h2.8v4.7H15V8.2" />,
  back: <path d="M17 10H3.5M8.5 5l-5 5 5 5" />,
  forward: <path d="M3 10h13.5M11.5 5l5 5-5 5" />,
  reload: <path d="M16.3 10a6.3 6.3 0 1 1-1.9-4.5M16.5 2.8v3.6h-3.6" />,
  close: <path d="m5 5 10 10M15 5 5 15" />,
  bell: <path d="M5.5 14V9a4.5 4.5 0 0 1 9 0v5l1.5 1.5H4zM8.5 17.5h3" />,
  download: <path d="M10 3v10m-4-4 4 4 4-4M4 16.5h12" />,
  plus: <path d="M10 4v12M4 10h12" />,
  search: <path d="M13.5 8.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12.2 12.2l4.3 4.3" />,
  report: <path d="M3.5 4.5h13v9h-7L6 16.5v-3H3.5zM10 6.8v2.8M10 11.6v.1" />,
  star: <path d="m10 3 2.1 4.5 4.9.6-3.6 3.4.9 4.9L10 14l-4.3 2.4.9-4.9L3 8.1l4.9-.6z" />,
  folder: <path d="M2.8 15.8V4.5h5l1.7 2h6v2.2M2.8 15.8 5 8.7h12.7l-2.2 7.1z" />,
  grid: (
    <path d="M3.5 3.5h5v5h-5zM11.5 3.5h5v5h-5zM3.5 11.5h5v5h-5zM11.5 11.5h5v5h-5z" />
  ),
  capture: <path d="M3 7V4h3M14 4h3v3M17 13v3h-3M6 16H3v-3M12.6 10a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0Z" />,
  split: <path d="M3 4h14v12H3zM10 4v12" />,
  panel: <path d="M3 4h14v12H3zM8 4v12" />,
  chevron: <path d="m7.5 5 5 5-5 5" />,
  key: <path d="M8.6 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM8.6 10h8.8M17.4 10v2.8M14.2 10v2.2" />,
  more: <path d="M5 10h.01M10 10h.01M15 10h.01" strokeWidth="2.4" />,
  gear: (
    <>
      <path d="M8.7 2.8h2.6l.4 2 1.7 1 1.9-.7 1.3 2.3-1.5 1.3v2l1.5 1.3-1.3 2.3-1.9-.7-1.7 1-.4 2H8.7l-.4-2-1.7-1-1.9.7L3.4 12l1.5-1.3v-2L3.4 7.4l1.3-2.3 1.9.7 1.7-1z" />
      <circle cx="10" cy="10" r="2.4" />
    </>
  )
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof PATHS

export function Icon({ name }: { readonly name: IconName }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 20 20" aria-hidden="true">
      {PATHS[name]}
    </svg>
  )
}

/** 앱 심볼. 옆의 글자가 이름을 말하므로 대체 글은 비운다. */
export function BrandMark() {
  return <img className="brand-mark" src={symbol} alt="" />
}
