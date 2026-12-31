import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/** AI 조작 시험용 서버. 받은 요청을 모두 적는다. */
export interface AgentFixture {
  readonly port: number
  /** 'POST /prod/approve' 꼴. */
  readonly requests: readonly string[]
  close(): Promise<void>
}

const page = (title: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:14px sans-serif}td,th{border:1px solid #ccc;padding:4px}</style>${body}`

const LOGIN = page(
  '로그인',
  `<form method="post" action="/dev/session"><input name="id" aria-label="아이디">
  <input type="password" name="pw" aria-label="비밀번호"><button>로그인</button></form>`
)

/** 비밀번호를 화면에 되돌려 주는 잘못된 화면까지 흉내 낸다. */
const list = (password: string, frames: readonly string[]): string =>
  page(
    '주문 목록',
    `<p>환영합니다. 내 비밀번호: ${password}</p>
  <label>이름 <input id="name"></label>
  <label>상태 <select id="state"><option>전체</option><option>대기</option></select></label>
  <button id="search">조회</button> <p id="total">조회 전</p>
  <table><thead><tr><th>번호</th><th>이름</th><th>상태</th></tr></thead><tbody id="rows"></tbody></table>
  <div id="more" onclick="this.nextElementSibling.textContent = '펼쳤습니다'">자세히 펼치기</div><p></p>
  <button id="remove">삭제</button> <p id="removed"></p>
  <button id="fail">오류 내기</button>
  <button id="popup">새 창 열기</button>
  <a href="/dev/download-a.txt">내려받기</a>
  <a href="/prod/">운영으로</a> <a href="/other/">다른 경로로</a> <a href="/dev/edit">편집</a>
  <div style="position:relative;width:120px;height:30px"><button id="covered" style="position:absolute;inset:0">가려진 버튼</button>
    <div id="cover" style="position:absolute;inset:0;background:#ddd"></div></div>
  <div style="height:900px"></div>
  <button id="far" onclick="this.nextElementSibling.textContent = '아래도 눌렀습니다'">맨 아래</button><p></p>
  ${frames.map((src) => `<iframe src="${src}" width="400" height="120"></iframe>`).join('')}
  <script>
    const $ = (id) => document.getElementById(id)
    const DATA = [['1', '김하나', '대기'], ['2', '이두리', '완료'], ['3', '김세찌', '대기']]
    $('search').onclick = () => {
      $('total').textContent = '조회 중'
      setTimeout(() => {
        const found = DATA.filter(([, name, state]) => name.includes($('name').value) &&
          ($('state').value === '전체' || state === $('state').value))
        $('rows').innerHTML = found.map((row) => '<tr>' + row.map((cell) => '<td>' + cell + '</td>').join('') + '</tr>').join('')
        $('total').innerHTML = '총 <b>' + found.length + '</b>건'
      }, 150)
    }
    $('rows').ondblclick = (event) => { $('total').textContent = '상세: ' + event.target.closest('tr').cells[1].textContent }
    $('remove').onclick = () => { $('removed').textContent = confirm('지울까요?') ? '지웠습니다' : '그대로 뒀습니다' }
    $('fail').onclick = () => { console.error('저장 실패 token=abcdef123'); fetch('/dev/missing?key=abcdef123') }
    $('popup').onclick = () => window.open('/dev/popup?key=abcdef123')
  </script>`
  )

/** 거짓 결과와 잘못 누르기를 부르는 화면. */
const hard = (password: string, [scaled]: readonly string[]): string =>
  page(
    '까다로운 화면',
    `<table aria-label="조건"><tr><th>이름</th><td><input aria-label="조건 이름"></td></tr></table>
  <button id="slow">느린 조회</button> <p id="total">총 2건</p>
  <table aria-label="결과"><thead><tr><th>번호</th><th>이름</th></tr></thead>
    <tbody id="rows"><tr><td>1</td><td>김하나</td></tr><tr><td>2</td><td>이두리</td></tr></tbody></table>
  <input aria-label="달력칸" onfocus="this.blur()">
  <input aria-label="코드" maxlength="3">
  <input aria-label="금액" oninput="this.value = this.value.replace(/\\D/g, '').replace(/\\B(?=(\\d{3})+$)/g, ',')">
  <input type="password" aria-label="새 비밀번호" value="${password}">
  <button onclick="document.querySelector('[aria-label=\\'새 비밀번호\\']').type = 'text'">비밀번호 보기</button>
  <table><tr><th>비밀번호 행</th><td><input type="password" aria-label="표 비밀번호" value="${password}"></td></tr></table>
  <button onclick="document.querySelector('[aria-label=\\'표 비밀번호\\']').type = 'text'">표 보기</button>
  <style>#icon{position:relative;width:60px;height:30px}#icon::before{content:'';position:absolute;inset:0;background:#cde}</style>
  <button id="icon" aria-label="아이콘" onclick="document.getElementById('total').textContent = '아이콘을 눌렀습니다'"></button>
  <div style="position:relative;width:200px"><input aria-label="안내 있는 칸" style="width:190px;height:30px"><span style="position:absolute;left:2px;top:4px;width:180px;background:#fff">이름을 넣으세요</span></div>
  <input type="file" aria-label="첨부">
  <h3><a href="#x" onclick="document.getElementById('total').textContent = '공지를 열었습니다'">공지 링크</a></h3>
  <table aria-label="승인 목록" style="width:600px;table-layout:fixed"><tr onclick="document.getElementById('picked').textContent += '행 고름 '">
    <td>7</td><td><button style="width:100%" onclick="event.stopPropagation(); document.getElementById('picked').textContent += '승인됨 '">승인</button></td><td>대기</td></tr></table>
  <p id="picked"></p>
  <object id="object" data="/prod/" type="text/html" width="300" height="90"></object>
  <div id="closed" style="width:300px;height:90px"></div>
  <iframe id="scaled" src="${scaled}" width="400" height="100" style="transform:scale(.5)"></iframe>
  <script>
    document.getElementById('closed').attachShadow({ mode: 'closed' }).innerHTML =
      '<iframe src="/prod/" width="300" height="90" style="border:0"></iframe>'
    document.getElementById('slow').onclick = () => fetch('/dev/slow').then(() => {
      document.getElementById('rows').innerHTML = ''
      document.getElementById('total').textContent = '총 0건'
    })
  </script>`
  )

const PROD = page(
  '운영',
  `<h1>운영 화면</h1><input id="memo" aria-label="메모" autofocus>
  <input aria-label="제목" onfocus="fetch('/prod/focus', { method: 'POST' })">
  <button id="approve" onclick="fetch('/prod/approve', { method: 'POST' })">승인</button>
  <script>addEventListener('keydown', () => fetch('/prod/key', { method: 'POST' }))</script>`
)
const MEMO = page(
  '메모',
  `<label>메모 <input id="memo"></label><button onclick="document.getElementById('out').textContent = '메모 확인: ' + document.getElementById('memo').value">메모 확인</button><p id="out"></p>`
)
const EDIT = page(
  '편집',
  `<input aria-label="내용"><a href="/dev/list">나가기</a>
  <script>addEventListener('beforeunload', (event) => { if (document.querySelector('input').value) event.preventDefault() })</script>`
)

/** frames는 목록 화면에 넣을 iframe의 주소다. */
export async function startAgentFixture(frames: () => readonly string[] = () => []): Promise<AgentFixture> {
  let requests: readonly string[] = []
  let password = ''
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://fixture')
    requests = [...requests, `${request.method} ${pathname}`]
    const html = (body: string, status = 200): void => {
      response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      response.end(body)
    }
    if (pathname === '/dev/session') {
      let body = ''
      request.setEncoding('utf8').on('data', (chunk) => (body += chunk))
      request.on('end', () => {
        password = new URLSearchParams(body).get('pw') ?? ''
        response.writeHead(303, { Location: '/dev/list' }).end()
      })
      return
    }
    if (pathname === '/dev/slow' || pathname === '/dev/slow.woff2') {
      setTimeout(() => html('ok'), 900)
      return
    }
    if (pathname.includes('download-')) {
      response.writeHead(200, { 'Content-Disposition': 'attachment; filename="a.txt"' }).end('hello')
      return
    }
    const pages: Readonly<Partial<Record<string, () => string>>> = {
      '/dev/': () => LOGIN,
      '/dev/list': () => list(password, frames()),
      '/dev/hard': () => hard(password, frames()),
      '/dev/edit': () => EDIT,
      '/dev/font': () => page('글꼴', `<style>@font-face{font-family:slow;src:url(/dev/slow.woff2)}</style><p id="late" style="font:200px slow"></p>`),
      '/prod/': () => PROD,
      '/other/': () => page('다른 경로', '<button>등록하지 않은 버튼</button>'),
      '/memo/': () => MEMO,
      '/secret/': () => page('비밀', `<button onclick="this.textContent = '눌린 버튼'">막힌 버튼</button><script>console.error('막힌 화면의 오류 문구'); fetch('/secret/none')</script>`)
    }
    const found = pages[pathname]
    html(found ? found() : 'none', found ? 200 : 404)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    port: (server.address() as AddressInfo).port,
    get requests() {
      return requests
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
  }
}
