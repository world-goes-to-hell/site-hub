import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { startMcp, type McpClient } from './agent-helpers'
import { startAgentFixture, type AgentFixture } from './fixtures/agent-pages'
import { launchApp } from './helpers'

const PASSWORD = 'pa-ss-비밀-1'

let main: AgentFixture
let memo: AgentFixture
let secret: AgentFixture
let userData: string
let app: ElectronApplication
let shell: Page
let mcp: McpClient

const site = (id: string, url: string, scope: string, env: string, order: number): object => {
  const flags = { favorite: false, notify: false, autoOpen: false }
  return { id, name: `${id} 사이트`, url, scope, project: 'ATLAS', env, color: 'navy', order, ...flags }
}
const connectionFile = (): string => join(userData, 'agent-connection.json')
const act = async (...steps: object[]): Promise<string> => (await mcp.call('act', { steps })).text

test.beforeEach(async () => {
  memo = await startAgentFixture()
  secret = await startAgentFixture()
  main = await startAgentFixture(() => [
    // 호스트가 달라야 다른 프로세스에서 돈다.
    `http://localhost:${memo.port}/memo/`,
    `http://127.0.0.1:${secret.port}/secret/`
  ])
  const base = `http://127.0.0.1:${main.port}`
  userData = await mkdtemp(join(tmpdir(), 'hub-e2e-'))
  const sites = [
    site('dev', `${base}/dev/`, '/dev', 'dev', 0),
    site('prod', `${base}/prod/`, '/prod', 'prod', 1),
    site('memo', `http://localhost:${memo.port}/memo/`, '/memo', 'dev', 2),
    site('dead', 'http://127.0.0.1:9/dev/', '/dev', 'dev', 3)
  ]
  await writeFile(join(userData, 'sites.json'), JSON.stringify(sites))
  app = await launchApp(userData)
  shell = await app.firstWindow()
  await expect(shell.getByRole('heading', { name: '홈', exact: true })).toBeVisible()
  await shell.evaluate(
    (password) =>
      window.hub.saveAccount({ siteId: 'dev', label: '시험 계정', username: 'tester-id', password }),
    PASSWORD
  )
  expect(await shell.evaluate(() => window.hub.setAgentControl(true))).toMatchObject({ ok: true })
  mcp = await startMcp(connectionFile())
})

test.afterEach(async () => {
  // 어떤 시험에서든 비밀번호가 AI에게 가면 안 된다.
  expect(mcp.output).not.toContain(PASSWORD.slice(0, -1))
  // 막힌 화면의 오류도 가면 안 된다.
  expect(mcp.output).not.toContain('막힌 화면의 오류 문구')
  expect(mcp.output).not.toContain('/secret/none')
  await mcp.close()
  await app.close().catch(() => undefined)
  await Promise.all([main.close(), memo.close(), secret.close()])
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

async function openHard(): Promise<string> {
  await signIn()
  return (await mcp.call('open', { site: 'dev', path: '/dev/hard' })).text
}

/** AI 창의 최상위 화면에서 실행한다. */
const inAgent = (js: string): Promise<unknown> =>
  app.evaluate(
    ({ webContents }, js) =>
      webContents
        .getAllWebContents()
        .find((each) => each.getURL().includes('/dev/'))
        ?.executeJavaScript(js) as Promise<unknown>,
    js
  )

async function signIn(): Promise<string> {
  const opened = await mcp.call('open', { site: 'dev' })
  expect(opened.text).toContain('저장한 계정을 채웠으니')
  return act({ do: 'click', target: 'button 로그인' }, { do: 'wait', text: '환영합니다' })
}

test('로그인하고 조회한 뒤 결과를 확인하고 캡처한다', async () => {
  const listed = await mcp.call('sites')
  expect(listed.text).toContain('dev | dev 사이트 | ATLAS | 개발 | 계정: 시험 계정')
  expect(listed.text).not.toContain('tester-id')

  const entered = await signIn()
  expect(entered).toContain('모든 동작을 마쳤습니다.')
  expect(entered).toContain('내 비밀번호: ***')
  expect(entered).toContain('combobox "상태" = "전체" [전체, 대기]')

  const found = await act(
    { do: 'fill', target: 'textbox 이름', value: '김' },
    { do: 'select', target: 'combobox 상태', value: '대기' },
    { do: 'click', target: 'button 조회' },
    { do: 'expect', text: '총 2건' },
    { do: 'expect', rows: { min: 2, max: 2 } }
  )
  expect(found).toContain('모든 동작을 마쳤습니다.')
  expect(found).toMatch(/f\d+e\d+ row 1 \| 김하나 \| 대기/)

  const detail = await act(
    { do: 'dblclick', target: 'row 3 | 김세찌 | 대기' },
    { do: 'expect', text: '상세: 김세찌' },
    { do: 'click', target: '자세히 펼치기' },
    { do: 'expect', text: '펼쳤습니다' },
    { do: 'click', target: 'button 맨 아래' },
    { do: 'expect', text: '아래도 눌렀습니다' }
  )
  expect(detail).toContain('모든 동작을 마쳤습니다.')

  const shot = await mcp.call('shot')
  const size = await app.evaluate(({ nativeImage }, data) => {
    const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
    return image.getSize()
  }, shot.image ?? '')
  expect(size).toEqual({ width: 1280, height: 800 })
  expect((await mcp.call('shot', { target: 'button 조회' })).image).toBeTruthy()
})

test('이름으로 열고, 조회와 첫 행 열기와 캡처를 한 번에 한다', async () => {
  expect((await mcp.call('open', { site: 'dev 사이트' })).text).toContain('저장한 계정을 채웠으니')
  const done = await mcp.call('act', {
    steps: [
      { do: 'click', target: 'button 로그인' },
      { do: 'wait', text: '환영합니다' },
      { do: 'fill', target: 'textbox 이름', value: '김' },
      { do: 'click', target: 'button 조회' },
      { do: 'expect', text: '총 2건' },
      { do: 'read', filter: '총' },
      { do: 'dblclick', row: 2 },
      { do: 'expect', text: '상세: 김세찌' }
    ],
    shot: 'page'
  })
  expect(done.text).toContain('모든 동작을 마쳤습니다.')
  expect(done.text).toContain('6번째 동작에서 읽은 줄:\ntext "총 2건"')
  expect(done.image).toBeTruthy()
})

test('아래에 붙은 버튼 줄에 덮인 요소를 드러내어 캡처한다', async () => {
  await signIn()
  await inAgent(`(() => {
    const box = document.createElement('div')
    box.id = 'box'
    box.style.cssText = 'height:200px;overflow:auto'
    box.innerHTML = '<div style="height:130px"></div><button id="cut" style="height:40px;display:block">덮인 버튼</button><div style="height:400px"></div><div id="foot" style="position:sticky;bottom:0;height:80px;background:white"></div>'
    document.body.prepend(box)
    scrollTo(0, 0)
  })()`)
  expect((await mcp.call('shot', { target: 'button 덮인 버튼' })).image).toBeTruthy()
  const isShown = await inAgent(`(() => {
    const [box, cut, foot] = ['box', 'cut', 'foot'].map((id) => document.getElementById(id).getBoundingClientRect())
    return cut.top >= box.top && cut.bottom <= foot.top
  })()`)
  expect(isShown).toBe(true)
})

test('등록한 iframe만 조작하고, 등록하지 않은 iframe은 막는다', async () => {
  await signIn()
  const { text } = await mcp.call('read')
  expect(text).toContain('막힌 화면')
  expect(text).not.toContain('막힌 버튼')
  const done = await act(
    { do: 'fill', target: 'textbox 메모', value: '안녕' },
    { do: 'click', target: 'button 메모 확인' },
    { do: 'expect', text: '메모 확인: 안녕' }
  )
  expect(done).toContain('모든 동작을 마쳤습니다.')
  const at = await app.evaluate(async ({ webContents }) => {
    const found = webContents.getAllWebContents().find((c) => c.getURL().includes('/dev/list'))
    const js = `(() => { const frame = document.querySelectorAll('iframe')[1]; frame.scrollIntoView()
      const box = frame.getBoundingClientRect(); return { x: box.x + 30, y: box.y + 20 } })()`
    return found?.executeJavaScript(js) as Promise<{ x: number; y: number }>
  })
  expect(await act({ do: 'click', at })).toContain('등록하지 않은 주소')
})

test('운영 화면은 읽기만 하고, 개발에서 운영으로 이동한 직후에도 조작하지 않는다', async () => {
  await signIn()
  const moved = await act(
    { do: 'click', target: 'link 운영으로' },
    { do: 'wait', text: '운영 화면' },
    { do: 'click', target: 'button 승인' }
  )
  expect(moved).toContain('3번째 동작에서 멈췄습니다: 운영 화면이라')

  expect((await mcp.call('open', { site: 'prod' })).text).toContain('button "승인"')
  for (const step of [
    { do: 'click', target: 'button 승인' },
    { do: 'dblclick', target: 'button 승인' },
    { do: 'click', at: { x: 200, y: 80 } },
    { do: 'fill', target: 'textbox 메모', value: '가' },
    { do: 'fill', target: 'textbox 제목', value: '가' },
    { do: 'press', key: 'Enter' }
  ]) {
    expect(await act(step)).toContain('운영 화면이라')
  }
  expect((await mcp.call('shot')).image).toBeTruthy()
  await shell.waitForTimeout(300)
  expect(main.requests.filter((request) => request.startsWith('POST /prod'))).toEqual([])
})

test('등록하지 않은 경로는 사용자가 허용해야 조작한다', async () => {
  await signIn()
  const blocked = await act({ do: 'click', target: 'link 다른 경로로' })
  expect(blocked).not.toContain('등록하지 않은 버튼')
  expect(blocked).toContain('이 주소 허용')
  const read = await mcp.call('read')
  expect(read.text).toContain('막힌 화면')
  expect(read.text).not.toContain('등록하지 않은 버튼')
  expect((await mcp.call('shot')).image).toBeUndefined()
  // 운영과 같은 서버라, 허용해도 읽기만 된다.
  await pressBar('#allow')
  expect((await mcp.call('read')).text).toContain('등록하지 않은 버튼')
  expect(await act({ do: 'click', target: 'button 등록하지 않은 버튼' })).toContain('읽기와 캡처만')
})

test('다른 서버의 막힌 iframe은 허용하면 조작한다', async () => {
  await signIn()
  await pressBar('#allow')
  const done = await act({ do: 'click', target: 'button 막힌 버튼' }, { do: 'expect', text: '눌린 버튼' })
  expect(done).toContain('모든 동작을 마쳤습니다.')
})

test('확인이 거짓으로 통과하지 않는다', async () => {
  await openHard()
  expect(await act({ do: 'expect', rows: { min: 1 } })).toContain('표가 여럿입니다')
  // 응답이 오기 전의 낡은 결과로 통과하면 안 된다.
  const searched = await act(
    { do: 'click', target: 'button 느린 조회' },
    { do: 'expect', rows: { min: 1 }, target: 'table 결과' }
  )
  expect(searched).toContain('2번째 동작에서 멈췄습니다: 표의 행이 0개입니다.')

  expect(await act({ do: 'fill', target: '달력칸', value: '20260101' })).toContain('1번째 동작에서 멈췄습니다')
  expect(await act({ do: 'fill', target: '코드', value: '12345' })).toContain("'123'")
  const filled = await act(
    { do: 'fill', target: '금액', value: '1234567' },
    { do: 'click', target: '공지 링크' },
    { do: 'expect', text: '공지를 열었습니다' }
  )
  expect(filled).toContain('모든 동작을 마쳤습니다.')
  expect(filled).toContain('1,234,567')
  const icon = await act(
    { do: 'click', target: 'button 아이콘' },
    { do: 'expect', text: '아이콘을 눌렀습니다' },
    { do: 'fill', target: '안내 있는 칸', value: '김' }
  )
  expect(icon).toContain('모든 동작을 마쳤습니다.')
})

test('읽은 뒤에 바뀐 행과 행 안의 버튼을 잘못 누르지 않는다', async () => {
  const text = await openHard()
  const ref = /(f\d+e\d+) row 1 \| 김하나/.exec(text)?.[1]
  await inAgent("document.querySelector('#rows td:last-child').textContent = '박다섯'")
  expect(await act({ do: 'click', target: ref })).toContain('읽은 뒤에 바뀌었습니다')
  const picked = await act({ do: 'click', target: 'row 7 | 승인 | 대기' }, { do: 'expect', text: '행 고름' })
  expect(picked).toContain('모든 동작을 마쳤습니다.')
  expect(picked).not.toContain('승인됨')
  expect(await act({ do: 'click', target: '첨부' })).toContain('파일 선택')
})

test('운영 화면을 어떻게 담아도 좌표로 누르지 못한다', async () => {
  await openHard()
  for (const selector of ['#object', '#closed']) {
    const at = (await inAgent(`(() => { const each = document.querySelector('${selector}'); each.scrollIntoView()
      const box = each.getBoundingClientRect(); return { x: box.x + 90, y: box.y + 70 } })()`)) as object
    expect(await act({ do: 'click', at })).toContain('운영 화면이라')
  }
  expect(await act({ do: 'fill', target: 'textbox 메모', value: '가' })).toMatch(/멈췄습니다/)
  await shell.waitForTimeout(300)
  expect(main.requests.filter((request) => request.startsWith('POST /prod'))).toEqual([])
})

test('비밀번호 보기를 켜고 값을 고쳐도 가린다', async () => {
  await openHard()
  await act(
    { do: 'click', target: 'button 비밀번호 보기' },
    { do: 'click', target: 'textbox 새 비밀번호' },
    { do: 'press', key: 'End' },
    { do: 'press', key: 'Backspace' }
  )
  const { text } = await mcp.call('read', { filter: '새 비밀번호' })
  expect(text).toContain('textbox "새 비밀번호" = "***"')
  await act(
    { do: 'click', target: 'button 표 보기' },
    { do: 'click', target: 'textbox 표 비밀번호' },
    { do: 'press', key: 'End' },
    { do: 'press', key: 'Backspace' }
  )
  expect((await mcp.call('read', { filter: '비밀번호 행' })).text).toMatch(/row 비밀번호 행 \| \*\*\*$/m)
})

test('글꼴을 받은 뒤에 캡처한다', async () => {
  await signIn()
  await mcp.call('open', { site: 'dev', path: '/dev/font' })
  // 화면이 열린 뒤에 그린 글자는 그때부터 글꼴을 받는다.
  await inAgent("document.getElementById('late').textContent = '가나다'; 0")
  const { image } = await mcp.call('shot')
  const dark = await app.evaluate(({ nativeImage }, data) => {
    const pixels = nativeImage.createFromBuffer(Buffer.from(data, 'base64')).toBitmap()
    return pixels.filter((value, at) => at % 4 === 0 && value < 60).length
  }, image ?? '')
  expect(dark).toBeGreaterThan(5000)
})

test('열리지 않는 사이트는 이유를 알린다', async () => {
  const { text } = await mcp.call('open', { site: 'dead' })
  expect(text).toContain('페이지를 열지 못했습니다')
  expect(text).not.toContain('이 주소 허용')
})

test('확인 창, 오류, 새 창, 내려받기를 알리고 가려진 버튼은 누르지 않는다', async () => {
  await signIn()
  const cancelled = await act({ do: 'click', target: 'button 삭제' }, { do: 'expect', text: '그대로 뒀습니다' })
  expect(cancelled).toContain('확인 창: 지울까요? (취소를 누름)')
  const accepted = await act(
    { do: 'click', target: 'button 삭제', accept: true },
    { do: 'expect', text: '지웠습니다' }
  )
  expect(accepted).toContain('(확인을 누름)')
  const noted = await act(
    { do: 'click', target: 'button 오류 내기' },
    { do: 'click', target: 'button 새 창 열기' },
    { do: 'click', target: 'link 내려받기' },
    { do: 'click', target: 'button 가려진 버튼' }
  )
  expect(noted).toContain('화면 오류: 저장 실패 token=***')
  expect(noted).toContain('실패한 요청: 404 GET')
  expect(noted).toContain('새 창을 막았습니다')
  expect(noted).toContain('내려받기를 막았습니다')
  expect(noted).toContain('다른 요소(div#cover)에 가려져')
  expect(noted).not.toContain('abcdef123')
  expect(await shell.evaluate(() => window.hub.getDownloads())).toEqual([])

  const stayed = await act(
    { do: 'click', target: 'link 편집' },
    { do: 'fill', target: 'textbox 내용', value: '가' },
    { do: 'click', target: 'link 나가기' }
  )
  expect(stayed).toContain('떠나지 않았습니다')
  expect(stayed).toContain('/dev/edit')
  const left = await act({ do: 'click', target: 'link 나가기', accept: true }, { do: 'wait', text: '환영합니다' })
  expect(left).toContain('모든 동작을 마쳤습니다.')
})

test('중지하면 다시 연결해도 거부하고, 사용자의 창은 포커스를 잃지 않는다', async () => {
  await app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows()
    window.focus()
    window.on('blur', () => {
      ;(globalThis as { blurred?: boolean }).blurred = true
    })
  })
  const isWatched = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFocused())
  await signIn()
  await mcp.call('shot')
  const focus = await app.evaluate(({ BaseWindow }) => ({
    blurred: (globalThis as { blurred?: boolean }).blurred === true,
    agent: BaseWindow.getAllWindows().some((each) => each.getTitle().startsWith('AI 조작') && each.isFocused())
  }))
  expect(focus.agent).toBe(false)
  if (isWatched) expect(focus.blurred).toBe(false)

  // 실행하는 중에 중지하면 함께 부탁한 캡처도 하지 않는다.
  const waiting = mcp.call('act', { steps: [{ do: 'wait', text: '나오지 않는 글자' }], shot: 'page' })
  await pressBar('#toggle')
  const halted = await waiting
  expect(halted.text).toContain('중지')
  expect(halted.image).toBeUndefined()
  expect((await mcp.call('read')).text).toContain('중지했습니다')
  await mcp.close()
  mcp = await startMcp(connectionFile())
  expect((await mcp.call('open', { site: 'dev' })).text).toContain('중지했습니다')
  await shell.evaluate(() => window.hub.resumeAgent())
  expect((await mcp.call('open', { site: 'dev' })).text).toContain('button "로그인"')
  // 끄면 창이 닫힌다.
  await shell.evaluate(() => window.hub.setAgentControl(false))
  expect((await mcp.call('read')).text).toMatch(/AI 조작/)
  await expect.poll(agentWindows).toBe(0)
})

const agentWindows = (): Promise<number> =>
  app.evaluate(
    ({ BaseWindow }) =>
      BaseWindow.getAllWindows().filter((each) => each.getTitle().startsWith('AI 조작')).length
  )

/** AI 창 위쪽 띠의 버튼을 누른다. 버튼이 보일 때까지 기다린다. */
async function pressBar(selector: string): Promise<void> {
  const click = (): Promise<boolean> =>
    app.evaluate(async ({ webContents }, selector) => {
      const bar = webContents.getAllWebContents().find((c) => c.getURL().endsWith('/agent.html'))
      const js = `(() => { const button = document.querySelector('${selector}')
        if (!button || button.offsetParent === null) return false
        button.click(); return true })()`
      return (await bar?.executeJavaScript(js)) === true
    }, selector)
  await expect.poll(click).toBe(true)
}
