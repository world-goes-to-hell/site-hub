import { ipcMain } from 'electron'
import { SITE_CHANNEL } from '../shared/ipc-site'
import type { AutofillController } from './autofill/controller'

/**
 * 사이트 화면이 보내는 메시지. 어느 화면이 보냈는지와 값의 형식은 controller가 확인한다.
 * senderFrame은 보낸 화면이 이동하면 null이 되므로 바로 읽는다.
 */
export function registerSiteIpc(autofill: AutofillController): void {
  ipcMain.on(SITE_CHANNEL.formFound, (event) => {
    void autofill.onFormFound(event.sender, event.senderFrame)
  })
  ipcMain.on(SITE_CHANNEL.formGone, (event) => {
    autofill.onFormGone(event.sender, event.senderFrame)
  })
  ipcMain.on(SITE_CHANNEL.submitted, (event, credential: unknown) => {
    void autofill.onSubmitted(event.sender, event.senderFrame, credential)
  })
}
