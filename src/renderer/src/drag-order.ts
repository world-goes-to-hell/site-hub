import { useRef, useState, type DragEvent, type HTMLAttributes } from 'react'

/** 글자 형식으로도, 내용으로도 담지 않는다. 사이트 화면에 떨어뜨려도 페이지가 읽을 것이 없다. */
const DRAG_TYPE = 'application/x-hub-order'

type DragProps = HTMLAttributes<HTMLElement> & { readonly 'data-drop'?: boolean }

export interface DragOrder {
  /** 잡고 끄는 요소에 편다. */
  source(key: string): DragProps
  /** 놓을 수 있는 요소에 편다. */
  target(key: string): DragProps
}

/**
 * 한 묶음 안에서 끌어다 놓아 순서를 바꾼다. 묶음마다 따로 부르므로
 * 다른 묶음에서 끌어 온 것은 받지 않는다.
 */
export function useDragOrder(move: (from: string, to: string) => void): DragOrder {
  const dragged = useRef<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const reset = (): void => {
    dragged.current = null
    setOver(null)
  }
  return {
    source: (key) => ({
      draggable: true,
      onDragStart(event: DragEvent) {
        dragged.current = key
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(DRAG_TYPE, '')
      },
      onDragEnd: reset
    }),
    target: (key) => ({
      'data-drop': over === key,
      onDragOver(event: DragEvent) {
        if (dragged.current === null || dragged.current === key) return
        event.preventDefault()
        setOver(key)
      },
      onDragLeave(event: DragEvent) {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setOver((current) => (current === key ? null : current))
      },
      onDrop(event: DragEvent) {
        const from = dragged.current
        if (from === null) return
        event.preventDefault()
        reset()
        if (from !== key) move(from, key)
      }
    })
  }
}
