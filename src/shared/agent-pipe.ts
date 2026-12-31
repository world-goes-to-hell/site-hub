// 앱과 bridge가 named pipe로 주고받는 형식. 한 줄에 JSON 하나이고, 첫 줄은 { token }이다.

/** 사용자 데이터 폴더에 두는 연결 정보. 앱을 켤 때마다 바뀐다. */
export interface AgentConnection {
  readonly pipe: string
  readonly token: string
}

export interface PipeRequest {
  readonly id: number
  readonly name: unknown
  readonly args?: unknown
}

/** 앞서 보낸 요청의 남은 동작을 버린다. */
export interface PipeCancel {
  readonly cancel: number
}

/** 도구의 답. image는 JPEG의 base64다. */
export type ToolResult =
  | { readonly text: string; readonly image?: string }
  | { readonly text?: string; readonly image: string }

export interface PipeResponse {
  readonly id: number
  readonly result: ToolResult
}

/** 나뉘어 온 글을 줄로 묶는다. 끝나지 않은 줄이 limit을 넘으면 null을 준다. */
export function createLineReader(limit: number): (chunk: string) => readonly string[] | null {
  let rest = ''
  return (chunk) => {
    const lines = `${rest}${chunk}`.split('\n')
    rest = lines.pop() ?? ''
    return rest.length > limit || lines.some((line) => line.length > limit) ? null : lines
  }
}
