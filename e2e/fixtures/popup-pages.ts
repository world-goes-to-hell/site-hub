import type { IncomingMessage } from 'node:http'

export interface Reply {
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

const HTML = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
const page = (title: string, body: string): Reply => ({
  headers: HTML,
  body: `<!doctype html><title>${title}</title>${body}`
})

/** 글자 한 줄이 있는 한 쪽짜리 PDF. */
function samplePdf(): string {
  const text = 'BT /F1 24 Tf 40 100 Td (Site.Hub PDF) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  const parts = objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`)
  const header = '%PDF-1.4\n'
  const offsets = parts.map((_, index) => (header + parts.slice(0, index).join('')).length)
  const rows = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  const start = (header + parts.join('')).length
  const table = `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${rows}`
  const trailer = `trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`
  return header + parts.join('') + table + trailer
}

/** 받은 값을 보여 주고, 확인을 누르면 띄운 화면에 알린 뒤 닫는 결재 창. */
const approval = (method: string, body: string): Reply =>
  page(
    '결재',
    `<p id="method">${method}</p><p id="doc">${new URLSearchParams(body).get('doc') ?? ''}</p>
     <button onclick="opener.approved(document.getElementById('doc').textContent); window.close()">확인</button>`
  )

/** 경로의 마지막 이름으로 고르는 화면. 없으면 null이다. */
export function popupPage(name: string, request: IncomingMessage, body: string): Reply | null {
  switch (name) {
    case 'approval':
      return approval(request.method ?? '', body)
    case 'links':
      return page(
        '링크',
        `<a id="same" href="other">같은 사이트</a><br>
         <a id="blank" href="other" target="_blank">새 탭</a><br>
         <a id="outside" href="http://localhost:1/x" target="_blank">외부</a>`
      )
    case 'download':
      return {
        headers: { ...HTML, 'Content-Disposition': 'attachment; filename="report.txt"' },
        body: 'report-body'
      }
    case 'report.pdf':
      return { headers: { 'Content-Type': 'application/pdf' }, body: samplePdf() }
    case 'upload':
      return page(
        '올리기',
        `<form method="post" enctype="multipart/form-data"><input type="file" name="file"><button>올리기</button></form>
         <p id="received">${/filename="([^"]*)"/.exec(body)?.[1] ?? ''}</p>`
      )
    default:
      return null
  }
}
