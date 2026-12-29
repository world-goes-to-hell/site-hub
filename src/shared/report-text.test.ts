import { describe, expect, it } from 'vitest'
import { maskText, maskUrl, reportText } from './report-text'

const token = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4'

describe('maskUrl', () => {
  it('검색 값과 # 뒤의 값을 가리고 이름은 남긴다', () => {
    expect(maskUrl('https://ex.co.kr/a?id=hong&page=3#access_token=xyz')).toBe(
      'https://ex.co.kr/a?id=***&page=***#access_token=***'
    )
  })

  it('화면을 가리키는 # 경로는 남긴다', () => {
    expect(maskUrl('https://ex.co.kr/#/board/list')).toBe('https://ex.co.kr/#/board/list')
  })

  it('경로의 토큰, 세션 값, 아이디와 비밀번호를 가린다', () => {
    expect(maskUrl(`https://u:p@ex.co.kr/reset/${token};jsessionid=AB`)).toBe(
      'https://ex.co.kr/reset/***'
    )
  })

  it('주소가 아니면 글로 보고 가린다', () => {
    expect(maskUrl('not a url hong@ex.co.kr')).toBe('not a url ***')
  })
})

describe('maskText', () => {
  it.each([
    ['메일 hong.gd@ex.co.kr 없음', '메일 *** 없음'],
    ['전화 010-1234-5678, 01012345678', '전화 ***, ***'],
    ['번호 900101-1234567', '번호 ***'],
    ['Authorization: Bearer abc.def-ghi', 'Authorization: ***'],
    ['{"password":"p@ss word","id":1}', '{"password":***,"id":1}'],
    ['token=abc123 실패', 'token=*** 실패'],
    [`세션 ${token} 만료`, '세션 *** 만료'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig_part 오류', '*** 오류'],
    ['GET https://ex.co.kr/a?q=1 failed', 'GET https://ex.co.kr/a?q=*** failed']
  ])('%s', (raw, masked) => {
    expect(maskText(raw)).toBe(masked)
  })

  it.each([
    ['500 GET https://ex.co.kr/s?corp=(%EC%A3%BC)%EC%BD%94&userId=hong', '500 GET https://ex.co.kr/s?corp=***&userId=***'],
    ["GET /api/user?name=hong&ssn=123 failed", 'GET /api/user?name=***&ssn=*** failed'],
    ['//ex.co.kr/a?user=hong', '//ex.co.kr/a?user=***'],
    ['HTTPS://ex.co.kr/a?id=hong', 'https://ex.co.kr/a?id=***'],
    ['(https://ex.co.kr/a?id=1)', '(https://ex.co.kr/a?id=***)'],
    ['userPw=hunter2 loginPw: hunter2 user_pw=hunter2 pw: hunter2', 'userPw=*** loginPw: *** user_pw=*** pw: ***'],
    ['pwdConfirm=hunter2 password2=hunter2', 'pwdConfirm=*** password2=***'],
    ['userPassword1: "hunter2" secretKey=abcd1234', 'userPassword1: *** secretKey=***'],
    ['비밀번호: hunter2', '비밀번호: ***'],
    [String.raw`{\"userId\":\"hong\",\"password\":\"hunter2\"}`, String.raw`{\"userId\":\"hong\",\"password\":***}`],
    ['Authorization: Token abc123', 'Authorization: ***'],
    ['Cookie: JSESSIONID=1A2B3C; SCOUTER=x1y2z3', 'Cookie: ***'],
    ['JSESSIONID=ABCD1234.tomcat1 만료', 'JSESSIONID=*** 만료'],
    ['+82-10-1234-5678 / 02-123-4567 / 070-1234-5678', '*** / *** / ***'],
    ['(010)1234-5678 / 010 - 1234 - 5678', '*** / ***'],
    ['900101 1234567 no_900101-1234567 tel_01012345678', '*** no_*** tel_***'],
    ['https://ex.co.kr/u/hong%40ex.co.kr', 'https://ex.co.kr/u/***']
  ])('%s', (raw, masked) => {
    expect(maskText(raw)).toBe(masked)
  })

  it.each([
    'handleClickOnSaveButton2 is not a function',
    'com.example.service.impl.UserServiceImpl2NotFoundException',
    'ERR_2026_USER_PERMISSION_DENIED_CODE / TB_USER_HIST_2024_BACKUP_TABLE',
    `vue@3.4.0-beta.1 app@1.2.3 icon@2x${'.png'}`,
    'token: undefined, token = null, password: required, authorization: failed',
    'requestId 1798511364025 처리 실패'
  ])('%s는 그대로 둔다', (plain) => {
    expect(maskText(plain)).toBe(plain)
  })

  it('비밀을 뜻하는 말이 되풀이되는 긴 글에서도 곧바로 끝난다', () => {
    const started = performance.now()
    maskText('token'.repeat(1600))
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('긴 숫자가 든 이름에서도 곧바로 끝난다', () => {
    const started = performance.now()
    maskText(`key${'1'.repeat(60)}-a upload_20261229143055123_123456789012_final`)
    expect(performance.now() - started).toBeLessThan(200)
  })

  it('화면, 함수, 테이블의 이름은 남겨 제보에 단서가 되게 한다', () => {
    const names = [
      'GET /api/user-permission-history-v2 failed',
      'fn_select_user_list_v2_callback is not defined',
      'table or view does not exist: tb_user_history_backup_2024',
      '(user_permission_list_step2.js:12)',
      'ctl00_ContentPlaceHolder1_gridView',
      'notice-detail-view-2026-list'
    ]
    for (const name of names) expect(maskText(name)).toBe(name)
  })

  it('글자와 숫자가 섞인 값은 나눠 적어도 가린다', () => {
    expect(maskText('id 3f9a1c7e-88b2-4d1f-9a0c-5e7b2d9c4a11')).toBe('id ***')
    expect(maskText('ghp_a1B2c3D4e5F6g7H8i9J0k1L2')).toBe('***')
  })

  it('값 없는 검색 이름이 앞에 있어도 뒤의 값을 가린다', () => {
    expect(maskText('GET /api/user?flag&userId=hong')).toBe('GET /api/user?flag&userId=***')
    expect(maskText('/list.do?&userName=hong')).toBe('/list.do?&userName=***')
  })

  it('따옴표로 묶인 Authorization 값도 가린다', () => {
    const cases = [
      '{"Authorization":"Basic aG9uZzpodW50ZXIy"}',
      '{"Authorization":"Token abc123def"}',
      "{Authorization: 'Basic aG9uZzpodW50ZXIy'}"
    ]
    for (const each of cases) {
      const masked = maskText(each)
      expect(masked).toContain('***')
      expect(masked).not.toMatch(/aG9u|abc123def/)
    }
  })

  it('pw로 끝나는 이름은 대소문자와 상관없이 가린다', () => {
    const names = ['userpw', 'userPW', 'USERPW', 'loginpw', 'mbrpw', 'newPw']
    for (const name of names) {
      expect(maskText(`${name}=hunter2`)).toBe(`${name}=***`)
      expect(maskText(`{"${name}":"hunter2"}`)).not.toContain('hunter2')
    }
    expect(maskText('stepwise=1 upward: true')).toBe('stepwise=1 upward: true')
  })

  it('특수문자가 든 비밀번호는 끝까지 가린다', () => {
    const cases = [
      'password=P@ss;w0rd!',
      'password: ab,cd',
      'password=ab&cd',
      '{"password":"a\\"bcd"}',
      "userPw='ab cd'"
    ]
    for (const each of cases) expect(maskText(each)).not.toMatch(/w0rd|cd/)
    expect(maskText('/a?password=x1&page=2')).toBe('/a?password=***&page=***')
  })

  it('= 없는 검색 값과 # 앞부분의 토큰, 이메일, 전화번호도 가린다', () => {
    const token = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4'
    for (const value of [token, 'hong@ex.co.kr', '01012345678']) {
      expect(maskUrl(`https://ex.co.kr/reset?${value}`)).toBe('https://ex.co.kr/reset?***')
    }
    expect(maskUrl(`https://ex.co.kr/#/reset/${token}/x=1`)).not.toContain(token)
    expect(maskUrl('https://ex.co.kr/#/user/hong@ex.co.kr/tab=1')).not.toContain('hong')
    expect(maskUrl('https://ex.co.kr/list?flag&page=2')).toBe('https://ex.co.kr/list?flag&page=***')
  })

  it('평범한 오류 문구와 긴 이름은 그대로 둔다', () => {
    const plain = "TypeError: Cannot read properties of undefined (reading 'getElementsByClassName')"
    expect(maskText(plain)).toBe(plain)
  })
})

describe('reportText', () => {
  const report = {
    site: 'ATLAS 홈페이지',
    env: '개발',
    url: 'https://dev.ex.co.kr/board?no=7',
    time: new Date(2026, 11, 29, 9, 5),
    version: '0.3.1',
    errors: ['TypeError: x is not a function (app.js:12)'],
    requests: ['500 POST https://dev.ex.co.kr/api/save?user=hong']
  }

  it('사이트, 주소, 시각, 오류를 가린 글로 만든다', () => {
    expect(reportText(report)).toBe(
      [
        '[오류 제보]',
        '사이트: ATLAS 홈페이지 (개발)',
        '주소: https://dev.ex.co.kr/board?no=***',
        '시각: 2026-12-29 09:05',
        '앱: Site.Hub 0.3.1',
        '',
        '증상: ',
        '',
        '화면 오류',
        '- TypeError: x is not a function (app.js:12)',
        '',
        '실패한 요청',
        '- 500 POST https://dev.ex.co.kr/api/save?user=***'
      ].join('\n')
    )
  })

  it('가린 뒤에 긴 줄을 줄여, 잘린 비밀값이 남지 않는다', () => {
    const error = `${'가'.repeat(298)} hong.gildong@ex.co.kr`
    const text = reportText({ ...report, errors: [error] })
    expect(text).not.toContain('hong')
    expect(text).toContain('…')
  })

  it('모은 것이 없으면 없다고 적는다', () => {
    const text = reportText({ ...report, errors: [], requests: [] })
    expect(text).toContain('화면 오류\n- 없음')
    expect(text).toContain('실패한 요청\n- 없음')
  })
})
