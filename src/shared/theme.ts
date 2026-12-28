/** 화면의 밝기. system이면 Windows의 설정을 따른다. */
export type Theme = 'light' | 'dark' | 'system'

const THEMES: Readonly<Record<Theme, true>> = { light: true, dark: true, system: true }

export const DEFAULT_THEME: Theme = 'light'

export const isTheme = (value: unknown): value is Theme =>
  typeof value === 'string' && Object.hasOwn(THEMES, value)
