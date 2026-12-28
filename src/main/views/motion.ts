// 사이트 화면을 시간에 맞춰 옮긴다. setBounds의 animate는 움직이는 동안 다시 부른 setBounds를
// 무시할 수 있어, 운영 경고 띠를 가린 채 남지 않도록 직접 옮긴다.

/** 화면 주사율보다 조금 자주 본다. 위치는 지난 시간으로 정하므로 늦게 불려도 느려지지 않는다. */
const FRAME_MS = 8

export interface Motion {
  /** 앞의 움직임은 끝 자리로 보내고 새로 시작한다. step에는 0부터 1까지의 진행을 준다. */
  run(ms: number, step: (progress: number) => void, done?: () => void): void
  /** 남은 움직임을 건너뛰고 끝 자리로 보낸다. */
  finish(): void
  active(): boolean
}

export function createMotion(isReduced: () => boolean): Motion {
  let stop: (() => void) | null = null
  const finish = (): void => stop?.()

  return {
    finish,
    active: () => stop !== null,
    run(ms, step, done) {
      finish()
      const startedAt = performance.now()
      const timer = setInterval(() => {
        const progress = (performance.now() - startedAt) / ms
        if (progress >= 1) finish()
        else step(progress)
      }, FRAME_MS)
      stop = () => {
        stop = null
        clearInterval(timer)
        step(1)
        done?.()
      }
      if (isReduced()) finish()
      else step(0)
    }
  }
}
