import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import type { Result } from '../../../shared/types'
import {
  drawMark,
  extendMark,
  isTiny,
  startMark,
  type CaptureTool,
  type Mark,
  type Point
} from '../capture-model'
import { ModalDialog } from './ModalDialog'

interface CaptureDialogProps {
  /** 캡처한 화면(PNG data URL). */
  readonly source: string
  onClose(): void
}

const TOOLS: readonly (readonly [CaptureTool, string])[] = [
  ['box', '상자'],
  ['arrow', '화살표'],
  ['pen', '펜'],
  ['cover', '가리기']
]
const LEAST_DRAG = 4
const FAILED = '요청을 처리하지 못했습니다. 다시 시도하세요.'

function useImage(source: string): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  useEffect(() => {
    let live = true
    const loading = new Image()
    loading.src = source
    loading.decode().then(
      () => live && setImage(loading),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [source])
  return image
}

/** 화면의 1px에 해당하는 그림의 픽셀. */
const unitOf = (canvas: HTMLCanvasElement): number =>
  canvas.width / Math.max(1, canvas.getBoundingClientRect().width)

function pointOn(event: PointerEvent<HTMLCanvasElement>): Point {
  const { left, top } = event.currentTarget.getBoundingClientRect()
  const unit = unitOf(event.currentTarget)
  return { x: (event.clientX - left) * unit, y: (event.clientY - top) * unit }
}

/** 끌어서 표시를 그린다. 그리는 중인 표시는 손을 뗄 때 더해진다. */
function useMarks(tool: CaptureTool) {
  const [marks, setMarks] = useState<readonly Mark[]>([])
  const [drawing, setDrawing] = useState<Mark | null>(null)
  const undo = useCallback(() => setMarks((all) => all.slice(0, -1)), [])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || event.shiftKey || event.code !== 'KeyZ') return
      event.preventDefault()
      undo()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [undo])
  const handlers = {
    onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
      if (event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      setDrawing(startMark(tool, pointOn(event)))
    },
    onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
      const to = pointOn(event)
      setDrawing((mark) => mark && extendMark(mark, to))
    },
    onPointerUp(event: PointerEvent<HTMLCanvasElement>) {
      if (drawing && !isTiny(drawing, LEAST_DRAG * unitOf(event.currentTarget))) {
        setMarks([...marks, drawing])
      }
      setDrawing(null)
    },
    onPointerCancel: () => setDrawing(null)
  }
  return { marks, shown: drawing ? [...marks, drawing] : marks, undo, handlers }
}

/** 캡처한 화면에 표시를 그려 복사하거나 파일로 저장한다. */
export function CaptureDialog({ source, onClose }: CaptureDialogProps) {
  const image = useImage(source)
  const [tool, setTool] = useState<CaptureTool>('box')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { marks, shown, undo, handlers } = useMarks(tool)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const target = canvas.current
    const context = target?.getContext('2d')
    if (!target || !context || !image) return
    context.drawImage(image, 0, 0)
    const unit = unitOf(target)
    shown.forEach((mark) => drawMark(context, mark, unit))
  }, [image, shown])

  /** 끝나면 창을 닫는다. 저장할 곳 고르기를 취소하면 창을 그대로 둔다. */
  const finish = async (send: (png: string) => Promise<Result<boolean>>): Promise<void> => {
    if (!canvas.current || !image) return
    setBusy(true)
    setError(null)
    const result = await send(canvas.current.toDataURL('image/png')).catch(() => null)
    setBusy(false)
    if (!result?.ok) return setError(result?.reason ?? FAILED)
    if (result.value) onClose()
  }
  const copy = (): void => void finish(window.hub.copyCapture)

  return (
    <ModalDialog
      title="화면 캡처"
      className="dialog-capture"
      busy={busy}
      error={error}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy}>
            닫기
          </button>
          <button type="button" onClick={() => void finish(window.hub.saveCapture)} disabled={busy || !image}>
            파일로 저장
          </button>
          <button type="submit" className="primary" data-initial-focus disabled={busy || !image}>
            복사
          </button>
        </>
      }
      onClose={onClose}
      onSubmit={copy}
    >
      <div className="capture-tools" role="group" aria-label="표시 도구">
        {TOOLS.map(([value, name]) => (
          <button key={value} type="button" aria-pressed={tool === value} onClick={() => setTool(value)}>
            {name}
          </button>
        ))}
        <button type="button" className="capture-undo" disabled={marks.length === 0} onClick={undo}>
          되돌리기
        </button>
      </div>
      <canvas
        ref={canvas}
        width={image?.naturalWidth ?? 1}
        height={image?.naturalHeight ?? 1}
        role="img"
        aria-label="캡처한 화면"
        {...handlers}
      />
    </ModalDialog>
  )
}
