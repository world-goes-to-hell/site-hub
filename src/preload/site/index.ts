// 사이트 화면용 preload. 페이지가 부를 수 있는 것은 알림을 넘기는 window.siteHub뿐이다.
// siteHub는 등록한 사이트에만 두고, 로그인 감시와 단축키는 임시 탭에도 둔다.
import { contextBridge, ipcRenderer } from 'electron'
import {
  SITE_CHANNEL,
  TEMP_TAB_ARG,
  type Credential,
  type FillOptions,
  type SiteHubApi
} from '../../shared/ipc-site'
import { watchLogin } from './login-watcher'
import { watchPageKeys } from './page-keys'

const watcher = watchLogin(window, {
  onFormFound: () => ipcRenderer.send(SITE_CHANNEL.formFound),
  onFormGone: () => ipcRenderer.send(SITE_CHANNEL.formGone),
  onSubmitted: (credential) => ipcRenderer.send(SITE_CHANNEL.submitted, credential)
})

ipcRenderer.on(SITE_CHANNEL.fill, (_event, credential: Credential, options: FillOptions) =>
  watcher.fill(credential, options)
)

watchPageKeys(window, (key) => ipcRenderer.send(SITE_CHANNEL.pageKey, key))

const siteHub: SiteHubApi = {
  version: 1,
  notify: (message) => ipcRenderer.send(SITE_CHANNEL.alert, message),
  dismiss: (room) => ipcRenderer.send(SITE_CHANNEL.dismissAlert, room),
  onNotificationClick: (callback) => {
    // 페이지가 여러 번 등록해도 마지막 것만 부른다.
    ipcRenderer.removeAllListeners(SITE_CHANNEL.openRoom)
    ipcRenderer.on(SITE_CHANNEL.openRoom, (_event, room: string, id: string) => callback(room, id))
    ipcRenderer.send(SITE_CHANNEL.clickReady)
  }
}

const isTempTab = process.argv.includes(TEMP_TAB_ARG)
if (process.isMainFrame && !isTempTab) contextBridge.exposeInMainWorld('siteHub', siteHub)
