import { setTimeout as sleep } from 'node:timers/promises'
import type { NativeImage, WebContents, WebContentsView } from 'electron'

/** 화면을 찍지 못해도 창은 열려야 한다. */
const CAPTURE_TIMEOUT_MS = 500
const CAPTURE_RETRY_MS = 100
const CAPTURE_QUALITY = 85

interface ShownView {
  readonly id: string
  readonly view: WebContentsView
}

/** 보이는 화면의 지금 모습. id마다의 data URL이고, 찍지 못한 화면은 빠진다. */
export async function photographViews(
  shown: readonly ShownView[]
): Promise<Readonly<Record<string, string>>> {
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), CAPTURE_TIMEOUT_MS))
  const shots = await Promise.all(
    shown.map(async ({ id, view }) => {
      const image = await Promise.race([view.webContents.capturePage().catch(() => null), late])
      if (!image || image.isEmpty()) return []
      const source = image.toJPEG(CAPTURE_QUALITY).toString('base64')
      return [[id, `data:image/jpeg;base64,${source}`] as const]
    })
  )
  return Object.fromEntries(shots.flat())
}

/** 창을 막 닫았으면 화면이 아직 숨어 있거나 그려지지 않았다. 잠시 뒤에 다시 찍는다. */
async function shoot(
  target: () => WebContents | undefined,
  triesLeft: number
): Promise<NativeImage | null> {
  const shot = target()?.capturePage().catch(() => null)
  const image = await Promise.race([shot ?? null, sleep(CAPTURE_TIMEOUT_MS, null)])
  if (image && !image.isEmpty()) return image
  if (triesLeft <= 1) return null
  await sleep(CAPTURE_RETRY_MS)
  return shoot(target, triesLeft - 1)
}

/** 원래 크기의 PNG data URL. target은 찍을 때마다 다시 물어본다. */
export async function photographPage(
  target: () => WebContents | undefined
): Promise<string | null> {
  const image = await shoot(target, 5)
  if (!image) return null
  // 배율이 큰 모니터에서도 찍힌 픽셀을 모두 남긴다.
  const png = image.toPNG({ scaleFactor: Math.max(1, ...image.getScaleFactors()) })
  return `data:image/png;base64,${png.toString('base64')}`
}
