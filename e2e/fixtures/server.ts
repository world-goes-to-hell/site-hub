import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { LOGIN_PAGES } from './login-pages'
import { popupPage } from './popup-pages'
import { selfSigned } from './self-signed'

export interface Fixture {
  readonly url: string
  close(): Promise<void>
}

const HTML = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
// 2x2 PNG.
const ICON = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwH4QZYAwAR8oH+Rq28akAAAAASUVORK5CYII=',
  'base64'
)

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

function signedInAs(request: IncomingMessage): string {
  const sid = /(?:^|;\s*)sid=([^;]*)/.exec(request.headers.cookie ?? '')?.[1]
  return sid ? decodeURIComponent(sid) : 'guest'
}

async function readBody(request: IncomingMessage): Promise<string> {
  let body = ''
  for await (const chunk of request.setEncoding('utf8')) body += chunk
  return body
}

async function respond(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const path = new URL(request.url ?? '/', 'http://fixture').pathname
  const name = path.split('/').at(-1) ?? ''
  const body = request.method === 'POST' ? await readBody(request) : ''
  if (name === 'icon.png') {
    response.writeHead(200, { 'Content-Type': 'image/png' }).end(ICON)
    return
  }
  if (name.startsWith('download-')) {
    const headers = { 'Content-Disposition': `attachment; filename="${name.slice('download-'.length)}"` }
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', ...headers })
    response.end(name.endsWith('.png') ? ICON : 'hello')
    return
  }
  const popup = popupPage(name, request, body)
  if (popup) {
    response.writeHead(200, popup.headers).end(popup.body)
    return
  }
  if (request.method === 'POST') {
    const id = new URLSearchParams(body).get('id') ?? ''
    // 분리하지 않으면 사이트끼리 덮어쓰도록 일부러 Path=/로 둔다. 쿠키는 포트를 구분하지 않는다.
    const cookie = `sid=${encodeURIComponent(id)}; Path=/; Max-Age=3600`
    response.writeHead(303, { 'Set-Cookie': cookie, Location: './' }).end()
    return
  }
  const loginPage = LOGIN_PAGES[name]
  const who = `<!doctype html><title>시험 화면</title><h1 id="who">${escapeHtml(signedInAs(request))}</h1>`
  response.writeHead(200, HTML).end(loginPage ?? who)
}

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
}

function answer(request: IncomingMessage, response: ServerResponse): void {
  respond(request, response).catch(() => response.writeHead(500).end())
}

async function start(server: Server, scheme: 'http' | 'https', port: number): Promise<Fixture> {
  await listen(server, port)
  return {
    url: `${scheme}://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      })
  }
}

/** port가 0이면 비어 있는 포트를 쓴다. url은 '/'로 끝나지 않는다. */
export function startFixture(port: number): Promise<Fixture> {
  return start(createServer(answer), 'http', port)
}

/** 믿을 수 없는 인증서를 쓰는 서버. */
export function startUntrustedFixture(): Promise<Fixture> {
  const server = createSecureServer(selfSigned('127.0.0.1'), answer)
  // 앞서 받아들인 연결을 다시 쓰는 경우를 시험할 수 있게 연결을 오래 둔다.
  server.keepAliveTimeout = 60_000
  return start(server, 'https', 0)
}
