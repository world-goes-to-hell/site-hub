// 등록한 사이트 화면용 preload. 페이지가 부를 수 있는 API는 하나도 노출하지 않는다.
import { ipcRenderer } from 'electron'
import { SITE_CHANNEL, type Credential, type FillOptions } from '../../shared/ipc-site'
import { watchLogin } from './login-watcher'

const watcher = watchLogin(window, {
  onFormFound: () => ipcRenderer.send(SITE_CHANNEL.formFound),
  onFormGone: () => ipcRenderer.send(SITE_CHANNEL.formGone),
  onSubmitted: (credential) => ipcRenderer.send(SITE_CHANNEL.submitted, credential)
})

ipcRenderer.on(SITE_CHANNEL.fill, (_event, credential: Credential, options: FillOptions) =>
  watcher.fill(credential, options)
)
