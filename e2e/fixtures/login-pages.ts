const FORM = `<form method="post"><input name="id"><input type="password" name="pw"><button>로그인</button></form>`
const page = (body: string): string => `<!doctype html><title>로그인</title>${body}`

/** 경로의 마지막 이름으로 고르는 로그인 화면. POST를 받으면 상위 경로로 보낸다. */
export const LOGIN_PAGES: Readonly<Record<string, string>> = {
  login: page(FORM),
  /** 두 번째 유형을 골라야 CSS로 입력칸이 나타난다. 속성은 바뀌지 않는다. */
  'login-member': page(`<style>#second-box { display: none } #second:checked ~ #second-box { display: block }</style>
    <input type="radio" name="kind" id="first" checked><input type="radio" name="kind" id="second">
    <div id="second-box">${FORM}</div>`),
  /** '#/login'에서만 양식을 그린다. 로그인은 화면 이동 없이 처리한다. */
  spa: page(`<div id="app"></div><script>
    const draw = () => setTimeout(() => {
      const atLogin = location.hash === '#/login'
      document.getElementById('app').innerHTML = atLogin
        ? '<input name="id"><input type="password" name="pw"><button type="button">로그인</button>'
        : '<p id="done">본문</p>'
      document.querySelector('button')?.addEventListener('click', () => {
        history.pushState(null, '', '#/main')
        draw()
      })
    }, 50)
    addEventListener('hashchange', draw)
    draw()
  </script>`),
  /** 아이디 칸의 input 처리에서 주소를 다른 사이트의 것으로 바꾼다. */
  hijack: page(`${FORM}<script>document.querySelector('[name=id]')
    .addEventListener('input', () => history.pushState(null, '', '/bbb/login'))</script>`),
  /** change가 일어날 때마다 입력칸을 새로 만든다. */
  redraw: page(`<div id="app"></div><script>
    window.draws = 0
    const draw = () => { window.draws += 1; document.getElementById('app').innerHTML = \`${FORM}\` }
    addEventListener('change', draw)
    draw()</script>`),
  /** 일반 버튼의 처리에서 form.submit()을 부른다. submit 이벤트가 생기지 않는다. */
  'login-script': page(`${FORM.replace('<button>', '<button type="button">')}<script>
    document.querySelector('button').onclick = () => document.querySelector('form').submit()</script>`),
  /** 글자로는 로그인 버튼인지 알 수 없는 버튼이 requestSubmit()을 부른다. */
  'login-request': page(`${FORM.replace('<button>로그인', '<button type="button">확인')}<script>
    document.querySelector('button').onclick = () => document.querySelector('form').requestSubmit()</script>`),
  /** 눌러도 사용자 활성 상태가 끝난 뒤(약 5초)에야 제출한다. */
  'login-script-late': page(`${FORM.replace('<button>', '<button type="button">')}<script>
    document.querySelector('button').onclick = () =>
      setTimeout(() => document.querySelector('form').submit(), 6000)</script>`),
  'login-request-late': page(`${FORM.replace('<button>로그인', '<button type="button">확인')}<script>
    document.querySelector('button').onclick = () =>
      setTimeout(() => document.querySelector('form').requestSubmit(), 6000)</script>`),
  /** 제출하자마자 스스로 닫는 로그인 창. */
  'login-close': page(`${FORM}<script>
    document.querySelector('form').onsubmit = () => { window.close(); return false }</script>`),
  /** 비밀번호 칸이 2개인 가입 화면. */
  signup: page(`<form method="post"><input name="id"><input type="password" name="pw">
    <input type="password" name="pw2"><button>로그인</button></form>`),
  /** 같은 사이트의 로그인 화면을 iframe으로 넣은 화면. */
  framed: page('<iframe src="login"></iframe>'),
  /** 같은 주소의 로그인 화면을 sandbox로 격리해 넣은 화면. */
  sandboxed: page('<iframe sandbox="allow-scripts allow-forms" src="login"></iframe>'),
  /** 로그인 양식이 frameset 안에 있다. */
  frameset: '<!doctype html><title>로그인</title><frameset rows="0%,100%"><frame src="about:blank"><frame src="login-code"></frameset>',
  /** 인증번호 칸도 비밀번호 모양이고, 로그인 버튼은 script를 부르는 링크다. */
  'login-code': page(`<form method="post"><input name="id"><input type="password" name="pw">
    <input type="password" name="usersms"><a href="javascript:document.forms[0].submit()"><span>LOGIN</span></a></form>`),
  /** 주소의 src를 iframe으로 넣는다. 다른 화면에 끼워 넣은 로그인을 만든다. */
  embed: page(`<iframe></iframe><script>
    document.querySelector('iframe').src = new URLSearchParams(location.search).get('src')</script>`)
}
