import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { AppState, ContentBounds, ShortcutName } from '../../shared/ipc-shell'
import { EXIT_MS } from '../../shared/motion'
import { slideInto, wait } from './motion'

/** main이 보내는 상태. 처음 받기 전에는 null이다. */
export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null)
  useEffect(() => {
    let live = true
    const unsubscribe = window.hub.onStateChanged(setState)
    // 그 사이에 새 상태가 왔으면 늦게 온 응답으로 덮어쓰지 않는다.
    void window.hub.getState().then((first) => {
      if (live) setState((current) => current ?? first)
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [])
  return state
}

/** 화면에 그려진 뒤에 끝난다. */
const painted = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

async function decode(source: string): Promise<void> {
  const image = new Image()
  image.src = source
  await image.decode().catch(() => undefined)
}

interface SiteCover {
  /** 탭 id마다의 마지막 모습. */
  readonly snapshots: Readonly<Record<string, string>>
  /** 사이트 화면이 물러나 창이나 메뉴가 보인다. 나타나는 움직임은 이때 시작한다. */
  readonly covered: boolean
}

/**
 * 사이트 화면은 앱 화면 위에 있어 창이나 메뉴를 열 때 숨긴다.
 * 그 자리가 하얗게 비지 않도록, 마지막 모습을 먼저 깔고 나서 숨긴다.
 * 닫힌 상태도 처음부터 알린다. 창이 열린 채 앱 화면을 새로고침하면 사이트 화면이 숨은 채로 남는다.
 */
export function useSiteSnapshot(isOpen: boolean): SiteCover {
  // 탭 id로 찾아 쓴다. 창에서 다른 사이트를 열어도 앞 사이트의 모습이 섞여 보이지 않는다.
  const [snapshots, setSnapshots] = useState<SiteCover['snapshots']>({})
  const [covered, setCovered] = useState(false)
  const hidden = useRef(false)
  useEffect(() => {
    let cancelled = false
    const hide = async (): Promise<void> => {
      const sources = await window.hub.captureSite().catch(() => ({}))
      await Promise.all(Object.values(sources).map(decode))
      if (cancelled) return
      // 닫히는 중에 다시 열면 화면이 이미 숨어 있어 찍을 수 없다. 깔아 둔 모습을 그대로 쓴다.
      if (Object.keys(sources).length > 0) setSnapshots(sources)
      await painted()
      if (cancelled) return
      hidden.current = true
      // 숨기지 못해도 창은 보여야 한다.
      await window.hub.setOverlayOpen(true).catch(() => undefined)
      if (!cancelled) setCovered(true)
    }
    const show = async (): Promise<void> => {
      setCovered(false)
      // 창이 옅어지는 동안 기다린다. 사이트 화면이 바로 나오면 그 위를 덮어 버린다.
      if (hidden.current) await wait(EXIT_MS)
      if (cancelled) return
      hidden.current = false
      await window.hub.setOverlayOpen(false)
      if (!cancelled) setSnapshots({})
    }
    void (isOpen ? hide() : show())
    return () => {
      cancelled = true
    }
  }, [isOpen])
  return { snapshots, covered }
}

/** 놓일 자리. 움직이는 중에도 흔들리지 않게, 늘 창에 붙어 있는 오른쪽 아래 끝에서 잰다. */
export function placeOf(element: HTMLElement): ContentBounds {
  const { width, height } = element.getBoundingClientRect()
  const { right, bottom } = document.documentElement.getBoundingClientRect()
  return { x: right - width, y: bottom - height, width, height }
}

/** 사이트 화면이 놓일 자리를 main에 알린다. 자리가 바뀐 때에만 보낸다. */
export function useContentBounds(): RefObject<HTMLElement | null> {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    let sent: ContentBounds | null = null
    const report = (): void => {
      const place = placeOf(element)
      if (sent && Object.values(sent).join() === Object.values(place).join()) return
      if (sent) slideInto(element, sent, place)
      sent = place
      void window.hub.setContentBounds(place)
    }
    report()
    // 오른쪽과 아래쪽 끝이 창에 붙어 있어, 위치가 바뀌면 크기도 바뀐다.
    const observer = new ResizeObserver(report)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return ref
}

function readStored<T>(key: string, parse: (raw: unknown) => T): T {
  try {
    return parse(JSON.parse(localStorage.getItem(key) ?? 'null'))
  } catch {
    return parse(null)
  }
}

/** main이 넘긴 단축키를 받는다. */
export function useShortcut(handle: (name: ShortcutName) => void): void {
  const latest = useRef(handle)
  useEffect(() => {
    latest.current = handle
  })
  useEffect(() => window.hub.onShortcut((name) => latest.current(name)), [])
}

/** 다시 켜도 남는 화면 설정. 저장하지 못하면 이번 실행에서만 유지한다. */
export function useStored<T>(key: string, parse: (raw: unknown) => T): [T, (value: T) => void] {
  const [value, setValue] = useState(() => readStored(key, parse))
  const store = (next: T): void => {
    setValue(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // 화면 설정일 뿐이므로 동작을 막지 않는다.
    }
  }
  return [value, store]
}
