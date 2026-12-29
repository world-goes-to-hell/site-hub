/** 비밀번호의 이름. 'pw'는 userpw, user_pw, userPW처럼 이름 끝에 붙은 것만 본다. */
export const PASSWORD_KEY = String.raw`[\w-]*(?:password|passwd|pwd)[\w-]*|[\w-]*pw\d*|비밀번호`

/** 토큰과 세션처럼 그 밖의 비밀을 뜻하는 말. */
export const TOKEN_KEY = String.raw`[\w-]*(?:secret|token|api[_-]?key|sess(?:ion)?[_-]?id)[\w-]*`

const SECRET_NAME = new RegExp(`^(?:${PASSWORD_KEY}|${TOKEN_KEY}|saml(?:request|response))$`, 'i')

/** 검색 값의 이름처럼 이름 하나만 볼 때 쓴다. 위의 조각은 대소문자를 가리지 않고 쓴다. */
export const isSecretName = (name: string): boolean => SECRET_NAME.test(name)
