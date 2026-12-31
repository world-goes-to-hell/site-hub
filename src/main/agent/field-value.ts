const core = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '')
const isNegative = (text: string): boolean => /^[^\p{L}\p{N}]*-/u.test(text)
const isDecimal = (text: string): boolean => /^-?[\d,]+\.\d+$/.test(text)

/**
 * 넣은 글자가 칸에 그대로 남았는지 본다. 자릿수 쉼표나 전화번호의 줄표처럼 칸이 넣거나 빼는 기호는 무시하고,
 * 소수점과 음수 부호처럼 뜻을 바꾸는 것은 견준다.
 */
export function keepsValue(text: string, value: string): boolean {
  const [sent, got] = [text, value].map((each) => each.replace(/\s+/g, ''))
  if (sent === got) return true
  if (core(sent) === '' || core(sent) !== core(got)) return false
  if (isNegative(sent) !== isNegative(got) || isDecimal(sent) !== isDecimal(got)) return false
  const marks = [...sent.replace(/[\p{L}\p{N},/-]/gu, '')]
  const left = [...got].reduce((at, letter) => (letter === marks[at] ? at + 1 : at), 0)
  return left === marks.length
}
