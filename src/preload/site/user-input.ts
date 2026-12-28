/** 사용자가 실제로 누르거나 친 것인지 본다. 페이지가 만든 이벤트는 false다. */
export function isByUser(event: Event): boolean {
  return event.isTrusted
}

/** 방금 사용자가 화면을 눌렀거나 키를 쳤는지 본다. */
export function isUserActive(view: Window): boolean {
  return view.navigator.userActivation.isActive
}
