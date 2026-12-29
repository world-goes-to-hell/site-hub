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
import type { ReportDraft } from '../report-draft'
import { ModalDialog } from './ModalDialog'
import { ReportPanel } from './ReportPanel'

interface CaptureDialogProps {
  /** 캡처한 화면(PNG data URL). 화면이 열리지 않은 오류 제보에는 없다. */
  readonly source?: string
  /** 오류 제보로 열었으면 제보 글. 그림과 글을 따로 복사하므로 복사해도 창을 닫지 않는다. */
  readonly report?: string
  /** 작성하던 제보를 다시 연 것이다. */
  readonly resumed?: boolean
  /** 다시 연 것이 다른 화면이나 오래전의 제보다. */
  readonly earlier?: boolean
  readonly initialMarks?: readonly Mark[]
  /** 창을 닫은 뒤에 이어 쓸 제보. 손댄 것이 없으면 null이다. */
  onDraft?(draft: ReportDraft | null): void
  /** 남긴 제보를 버리고 보고 있는 화면으로 새로 만든다. */
  onRestart?(): void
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

function useImage(source: string | undefined): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  useEffect(() => {
    if (source === undefined) return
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
function useMarks(tool: CaptureTool, initial: readonly Mark[]) {
  const [marks, setMarks] = useState<readonly Mark[]>(initial)
  const [drawing, setDrawing] = useState<Mark | null>(null)
  const undo = useCallback(() => setMarks((all) => all.slice(0, -1)), [])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.ctrlKey || event.shiftKey || event.code !== 'KeyZ') return
      // 글을 고치는 중이면 글을 되돌린다.
      if (event.target instanceof HTMLTextAreaElement) return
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

/** 제보 글과 그 복사. 무엇을 복사했는지 알려 준다. */
function useReport(initial: string, run: (request: () => Promise<Result<boolean>>) => Promise<boolean>) {
  const [text, setText] = useState(initial)
  const copy = async (): Promise<boolean> => run(() => window.hub.copyReport(text))
  return { text, setText, copy }
}

/** 캡처한 화면에 표시를 그려 복사하거나 파일로 저장한다. */
export function CaptureDialog(props: CaptureDialogProps) {
  const { source, report, resumed = false, initialMarks = [], onDraft, onRestart, onClose } = props
  const [confirmed, setConfirmed] = useState(false)
  /** 이전 제보를 이어 쓸지 고르기 전에는 내보내지 않는다. */
  const held = props.earlier === true && !confirmed
  const isReport = report !== undefined
  const hasImage = source !== undefined
  const image = useImage(source)
  const [tool, setTool] = useState<CaptureTool>('box')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const { marks, shown, undo, handlers } = useMarks(tool, initialMarks)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const target = canvas.current
    const context = target?.getContext('2d')
    if (!target || !context || !image) return
    context.drawImage(image, 0, 0)
    const unit = unitOf(target)
    shown.forEach((mark) => drawMark(context, mark, unit))
  }, [image, shown])

  /** 요청이 되면 true다. 안 되면 이유를 보여 준다. */
  const attempt = async (request: () => Promise<Result<boolean>>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    setDone(null)
    const result = await request().catch(() => null)
    setBusy(false)
    if (!result?.ok) setError(result?.reason ?? FAILED)
    return result?.ok === true && result.value
  }
  const { text, setText, copy: copyText } = useReport(report ?? '', attempt)
  const [copied, setCopied] = useState(false)
  const touched = resumed || copied || marks.length > 0 || text !== report

  // 고치면 복사한 것과 달라지므로 "복사했습니다"를 지운다.
  useEffect(() => setDone(null), [marks, text])
  const keep = useRef(onDraft)
  useEffect(() => {
    keep.current = onDraft
  })
  useEffect(() => {
    if (isReport) keep.current?.(touched ? { source, report: text, marks } : null)
  }, [isReport, touched, source, text, marks])

  /** 끝나면 창을 닫는다. 저장할 곳 고르기를 취소하거나 오류 제보 중이면 창을 그대로 둔다. */
  const finish = async (
    send: (png: string) => Promise<Result<boolean>>,
    message: string
  ): Promise<void> => {
    const target = canvas.current
    if (!target || !image) return
    if (!(await attempt(() => send(target.toDataURL('image/png'))))) return
    setCopied(true)
    if (isReport) setDone(message)
    else onClose()
  }
  const copy = (): void => {
    if (!held) void finish(window.hub.copyCapture, '그림을 복사했습니다.')
  }
  const save = (): void => void finish(window.hub.saveCapture, '그림을 저장했습니다.')
  const copyReport = async (): Promise<void> => {
    if (!(await copyText())) return
    setCopied(true)
    setDone('글을 복사했습니다.')
  }

  return (
    <ModalDialog
      title={isReport ? '오류 제보' : '화면 캡처'}
      className={
        isReport ? `dialog-capture dialog-report${hasImage ? '' : ' dialog-report-text'}` : 'dialog-capture'
      }
      busy={busy}
      error={error}
      footer={
        <>
          {(done !== null || (resumed && !held)) && (
            <span className="capture-done" role="status">
              {done ?? '작성하던 제보입니다.'}
            </span>
          )}
          {resumed && !held && (
            <button type="button" onClick={onRestart} disabled={busy}>
              새로 만들기
            </button>
          )}
          <button type="button" onClick={onClose} disabled={busy}>
            닫기
          </button>
          {hasImage && (
            <>
              <button type="button" onClick={save} disabled={busy || !image || held}>
                파일로 저장
              </button>
              <button
                type="submit"
                className="primary"
                data-initial-focus={isReport ? undefined : true}
                disabled={busy || !image || held}
              >
                {isReport ? '그림 복사' : '복사'}
              </button>
            </>
          )}
        </>
      }
      onClose={onClose}
      onSubmit={copy}
    >
      {held && (
        <div className="report-earlier" role="alert">
          <p>이전에 작성하던 제보입니다. 지금 화면의 제보는 "새로 만들기"를 누르세요.</p>
          <button type="button" onClick={() => setConfirmed(true)}>
            이어 쓰기
          </button>
          <button type="button" onClick={onRestart}>
            새로 만들기
          </button>
        </div>
      )}
      {hasImage && (
      <div className="capture-sheet">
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
      </div>
      )}
      {isReport && (
        <ReportPanel
          text={text}
          disabled={busy || held}
          onChange={setText}
          onCopy={() => void copyReport()}
        />
      )}
    </ModalDialog>
  )
}
