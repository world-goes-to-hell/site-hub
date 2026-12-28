// 설치한 앱은 공개 저장소의 GitHub Release에서 업데이트를 받는다. 환경 변수로 주소를 주면 그 서버를 쓴다(업데이트 시험용).
const GITHUB = {
  provider: 'github',
  owner: 'world-goes-to-hell',
  repo: 'site-hub',
  releaseType: 'release'
}
const url = (process.env.SITE_HUB_UPDATE_URL ?? '').trim()

/** 설치 파일에 서명이 없어, 암호화하지 않은 주소에서는 다른 파일로 바뀌어도 알 수 없다. http는 시험용으로 이 PC만 받는다. */
const LOCAL_HOSTS = ['localhost', '127.0.0.1']

function isSafe(address) {
  if (!/^https?:\/\/./i.test(address) || !URL.canParse(address)) return false
  const { protocol, hostname } = new URL(address)
  return protocol === 'https:' || LOCAL_HOSTS.includes(hostname)
}

if (url !== '' && !isSafe(url)) {
  throw new Error(
    'SITE_HUB_UPDATE_URL은 https://로 시작하는 주소여야 합니다. http://는 시험용 localhost와 127.0.0.1에만 쓸 수 있습니다.'
  )
}

module.exports = {
  extends: 'file:./electron-builder.yml',
  publish: url === '' ? GITHUB : { provider: 'generic', url }
}
