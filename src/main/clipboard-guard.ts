/** 비밀번호를 복사할 때 쓰는 클립보드. */
export interface SecretClipboard {
  /** 클립보드 기록과 클라우드 클립보드에 남기지 않도록 표시해 쓴다. */
  writeSecret(text: string): Promise<void>
  readText(): Promise<string>
  clear(): void
}

export interface ClipboardGuard {
  copySecret(text: string): Promise<void>
  /** 앱을 끝낼 때 부른다. 복사한 값이 남아 있으면 바로 지우고, 그 뒤에는 복사하지 않는다. */
  dispose(): Promise<void>
}

/**
 * Electron의 클립보드 호출은 다른 프로그램이 잡고 있어도 실패를 알리지 않는다(Windows).
 * 쓰기는 조용히 버려지고 읽기는 ''를 돌려주므로, 읽어서 확인한 것만 믿는다.
 */
const WRITE = { attempts: 5, intervalMs: 100 }
/** 30초 뒤에 지우지 못했을 때 다시 시도하는 간격과 횟수. */
const RETRY = { attempts: 30, intervalMs: 1_000 }
/** 종료할 때 다시 시도하는 간격과 횟수. 종료를 기다려 주는 3초 안에 끝나야 한다. */
const QUIT = { attempts: 10, intervalMs: 200 }
/** 비밀번호를 덮어쓰는 글. 읽히면 비밀번호가 없어졌다는 증거다. */
const WIPED_MARK = 'Site.Hub: 복사한 비밀번호를 지웠습니다.'

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** 쓴 값이 읽힐 때까지 몇 번 시도한다. */
async function writeConfirmed(clipboard: SecretClipboard, text: string): Promise<void> {
  for (let attempt = 1; attempt <= WRITE.attempts; attempt += 1) {
    await clipboard.writeSecret(text)
    if ((await clipboard.readText()) === text) return
    await sleep(WRITE.intervalMs)
  }
  throw new Error('클립보드에 쓰지 못했습니다.')
}

/**
 * 한 번 지워 본다. secrets 중 어느 것도 남아 있지 않다고 확인되면 true.
 * ''는 비었는지, 그림인지, 잡혀 있는지 알 수 없어 아무것도 하지 않는다.
 */
async function tryWipe(clipboard: SecretClipboard, secrets: readonly string[]): Promise<boolean> {
  try {
    let current = await clipboard.readText()
    if (secrets.includes(current)) {
      // clear()는 지워졌는지 알 수 없어, 먼저 다른 글로 덮고 읽어서 확인한다.
      await clipboard.writeSecret(WIPED_MARK)
      current = await clipboard.readText()
      if (current === WIPED_MARK) clipboard.clear()
    }
    return current !== '' && !secrets.includes(current)
  } catch {
    return false
  }
}

type InOrder = (task: () => Promise<void>) => Promise<void>

/** 쓰기와 지우기가 섞이면 새로 복사한 값을 놓치므로 하나씩 실행한다. */
function createQueue(): InOrder {
  let tail: Promise<unknown> = Promise.resolve()
  return (task) => {
    const done = tail.then(task)
    tail = done.catch(() => undefined)
    return done
  }
}

/** 지우기 예약. wipe가 false면 잠시 뒤 다시 시도한다. */
function createWipeTimer(wipe: () => Promise<boolean>, inOrder: InOrder) {
  let timer: ReturnType<typeof setTimeout> | undefined
  /** 예약이 바뀌면 올라간다. 지난 예약이 새로 복사한 값을 지우지 않게 한다. */
  let round = 0

  const cancel = (): void => {
    clearTimeout(timer)
    timer = undefined
    round += 1
  }
  const schedule = (ms: number, retries = RETRY.attempts): void => {
    cancel()
    const own = round
    timer = setTimeout(() => {
      void inOrder(async () => {
        if (own !== round) return
        timer = undefined
        if (!(await wipe()) && retries > 0) schedule(RETRY.intervalMs, retries - 1)
      })
    }, ms)
  }
  return { schedule, cancel, isScheduled: (): boolean => timer !== undefined }
}

/** 복사한 값은 delayMs 뒤에 지운다. 그 사이에 다른 것을 복사했으면 그대로 둔다. */
export function createClipboardGuard(
  clipboard: SecretClipboard,
  delayMs = 30_000
): ClipboardGuard {
  /** 클립보드에 있을 수 있어 지워야 하는 값들. */
  let secrets: readonly string[] = []
  let disposed = false
  const inOrder = createQueue()
  const wipe = async (): Promise<boolean> => {
    if (secrets.length === 0) return true
    const wiped = await tryWipe(clipboard, secrets)
    if (wiped) secrets = []
    return wiped
  }
  const timer = createWipeTimer(wipe, inOrder)

  return {
    copySecret: (text) =>
      inOrder(async () => {
        if (disposed) throw new Error('앱을 끝내는 중이라 복사하지 않았습니다.')
        // 확인에 실패해도 쓰였을 수 있으므로 먼저 지울 목록에 넣는다. 앞의 값도 계속 둔다.
        secrets = [...secrets, text]
        try {
          await writeConfirmed(clipboard, text)
        } catch (error) {
          if (!timer.isScheduled()) timer.schedule(delayMs)
          throw error
        }
        secrets = [text]
        timer.schedule(delayMs)
      }),
    dispose() {
      disposed = true
      return inOrder(async () => {
        timer.cancel()
        for (let attempt = 1; !(await wipe()) && attempt < QUIT.attempts; attempt += 1) {
          await sleep(QUIT.intervalMs)
        }
      })
    }
  }
}
