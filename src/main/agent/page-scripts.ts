/* 페이지의 격리된 world에서 실행하는 함수. 페이지가 바꿔 둔 함수의 영향을 받지 않는다. */

/** 포커스가 있는 요소. 이름이 activeElement인 요소로 속일 수 없게 원래의 속성을 읽는다. */
export const ACTIVE = `() => {
  const read = (root, type) =>
    Object.getOwnPropertyDescriptor(type.prototype, 'activeElement').get.call(root)
  let found = read(document, Document)
  while (found && found.shadowRoot && read(found.shadowRoot, ShadowRoot)) found = read(found.shadowRoot, ShadowRoot)
  return found
}`

/** 이 요소에 포커스가 있는지 본다. */
export const IS_ACTIVE = `function () {
  const root = this.getRootNode()
  const type = root === document ? Document : ShadowRoot
  const active = Object.getOwnPropertyDescriptor(type.prototype, 'activeElement').get.call(root)
  return active === this || (this.isContentEditable && active !== null && active.contains(this))
}`

/** 누를 수 있으면 '', 아니면 이유. 글자를 넣을 때는 칸 안에 겹쳐 놓은 안내 글자를 무시한다. */
export const WHY_BLOCKED = `function (hit, isTyping) {
  if (this.matches && this.matches(':disabled')) return '비활성 상태라 누를 수 없습니다.'
  const name = hit.localName ? hit.localName + (hit.id ? '#' + hit.id : '') : '글자'
  const inner = 'a[href], button, input, select, textarea, [role=button], [role=link], [role=checkbox]'
  for (let node = hit; node; node = node.parentNode || node.host) {
    if (node === this) return ''
    if (this.localName !== 'label' && node.matches && node.matches(inner)) {
      return '누를 자리에 안쪽의 다른 요소(' + name + ')가 있습니다. 그 요소나 좌표로 누르세요.'
    }
  }
  if ([...(this.labels || [])].some((label) => label.contains(hit))) return ''
  if (isTyping && hit.getBoundingClientRect && hit.textContent.trim()) {
    const [box, over] = [this.getBoundingClientRect(), hit.getBoundingClientRect()]
    const isInside = over.left >= box.left - 1 && over.right <= box.right + 1 &&
      over.top >= box.top - 1 && over.bottom <= box.bottom + 1
    if (isInside) return ''
  }
  return '다른 요소(' + name + ')에 가려져 누를 수 없습니다.'
}`

/** 입력칸의 종류와 값. 입력칸이 아니면 글자다. */
export const READ_VALUE = `function () {
  return 'value' in this
    ? { type: this.type, value: this.value }
    : { type: '', value: this.textContent }
}`

/** 글자를 넣을 수 있게 고르고 ''를, 넣을 수 없으면 이유를 돌려준다. */
export const SELECT_ALL = `function () {
  const tag = this.tagName
  const type = tag === 'INPUT' ? this.type : ''
  if (type === 'file') return '파일은 넣을 수 없습니다.'
  const isField = tag === 'TEXTAREA' || (tag === 'INPUT' &&
    !['button', 'submit', 'reset', 'checkbox', 'radio', 'image', 'hidden'].includes(type))
  if (!isField && !this.isContentEditable) return '글자를 넣을 수 있는 칸이 아닙니다.'
  if (this.disabled) return '비활성 상태라 입력할 수 없습니다.'
  if (this.readOnly) return '읽기 전용이라 입력할 수 없습니다. 옆의 버튼이나 달력으로 고르는 칸일 수 있습니다.'
  this.focus()
  if (isField) { this.select(); return '' }
  const range = document.createRange()
  range.selectNodeContents(this)
  const selection = getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
  return ''
}`

/** 달력처럼 글자를 칠 수 없는 칸이면 값을 바로 넣고 결과를, 보통 칸이면 null을 돌려준다. */
export const SET_SPECIAL = `function (text) {
  if (this.tagName !== 'INPUT') return null
  if (!['date', 'time', 'month', 'week', 'datetime-local', 'color', 'range'].includes(this.type)) return null
  this.value = text
  if (this.value.toLowerCase() !== text.toLowerCase()) return '이 칸에 맞는 값이 아닙니다. 종류: ' + this.type
  this.dispatchEvent(new Event('input', { bubbles: true }))
  this.dispatchEvent(new Event('change', { bubbles: true }))
  return ''
}`

export const CHOOSE = `function (wanted) {
  if (this.tagName !== 'SELECT') return '고르는 칸이 아닙니다. click으로 연 뒤 항목을 누르세요.'
  if (this.disabled) return '비활성 상태라 고를 수 없습니다.'
  const clean = (text) => text.replace(/\\s+/g, ' ').trim()
  const options = [...this.options]
  const found = options.find((option) => clean(option.text) === clean(wanted)) ||
    options.find((option) => option.value === wanted)
  if (!found) return '고를 수 있는 항목이 아닙니다: ' + options.slice(0, 30).map((option) => clean(option.text)).join(', ')
  if (found.disabled) return '고를 수 없게 막힌 항목입니다.'
  this.focus()
  if (this.multiple) found.selected = true
  else this.value = found.value, this.selectedIndex = found.index
  this.dispatchEvent(new Event('input', { bubbles: true }))
  this.dispatchEvent(new Event('change', { bubbles: true }))
  return ''
}`
