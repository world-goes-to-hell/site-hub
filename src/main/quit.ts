/** Electron의 app에서 쓰는 부분. */
export interface QuitApp {
  on(event: 'will-quit', listener: (event: { preventDefault(): void }) => void): unknown
  quit(): void
}

export type QuitTasks = readonly (() => Promise<void>)[]

export interface QuitPath {
  /** 앱이 끝나기 전에 마쳐야 하는 일을 건다. 오래 걸리면 기다리지 않는다. */
  finishBefore(tasks: QuitTasks): void
  /** 같은 종료 절차를 거친 뒤 action을 실행하고 끝낸다. 업데이트 설치에 쓴다. */
  quitThen(action: () => void): void
  /** 사용자가 종료를 취소했다. 기다리던 action을 버려 다음 종료에서 실행하지 않는다. */
  cancel(): void
}

const NOTHING = (): void => undefined

/** requestQuit은 저장하지 않은 화면을 물은 뒤 앱을 끝낸다. */
export function createQuitPath(
  app: QuitApp,
  timeoutMs: number,
  requestQuit: () => void = () => app.quit()
): QuitPath {
  let finished = false
  let lastAction = NOTHING
  const finishBefore = (tasks: QuitTasks): void => {
    app.on('will-quit', (event) => {
      if (finished) return
      event.preventDefault()
      const timeout = new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
      void Promise.race([Promise.allSettled(tasks.map((task) => task())), timeout]).then(() => {
        finished = true
        // will-quit 처리가 끝나기 전에 부른 quit은 무시되어 앱이 종료되지 않는다.
        setImmediate(() => {
          try {
            lastAction()
          } finally {
            app.quit()
          }
        })
      })
    })
  }
  return {
    finishBefore,
    quitThen(action) {
      lastAction = action
      requestQuit()
    },
    cancel() {
      lastAction = NOTHING
    }
  }
}
