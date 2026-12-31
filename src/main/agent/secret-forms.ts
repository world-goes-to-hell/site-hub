const HTML: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

/** 비밀번호가 주소, 오류, 화면의 코드에 나올 때의 꼴. */
export function secretForms(password: string): readonly string[] {
  const encoded = encodeURIComponent(password)
  const html = password.replace(/[&<>"']/g, (letter) => HTML[letter])
  return [
    ...new Set([
      password,
      encodeURI(password),
      encoded,
      encoded.replace(/%../g, (code) => code.toLowerCase()),
      new URLSearchParams({ p: password }).toString().slice(2),
      Buffer.from(password).toString('base64'),
      JSON.stringify(password).slice(1, -1),
      html,
      html.replaceAll('&#39;', '&#x27;')
    ])
  ]
}
