/**
 * 사이트에 알리는 브라우저 이름에서 앱 이름과 Electron을 빼고, Chrome처럼 버전의 첫 자리만 남긴다.
 * 모르는 브라우저를 다르게 다루는 사이트가 있다.
 */
export function browserUserAgent(userAgent: string): string {
  return userAgent.replace(
    /\(KHTML, like Gecko\) .*?Chrome\/(\d+)\S* .*?(Safari\/\S+)$/,
    '(KHTML, like Gecko) Chrome/$1.0.0.0 $2'
  )
}
