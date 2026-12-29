import { ipcMain, type IpcMainEvent, type WebContents } from 'electron'
import { SITE_CHANNEL } from '../shared/ipc-site'
import type { AlertSource, Alerts } from './alerts'
import type { AutofillController } from './autofill/controller'
import type { RoomClicks } from './room-clicks'
import { runPageKey } from './shortcuts'

function sourceOf({ sender, senderFrame }: IpcMainEvent): AlertSource<WebContents> {
  return {
    contents: sender,
    origin: senderFrame?.origin ?? '',
    isMainFrame: senderFrame !== null && senderFrame.parent === null
  }
}

/**
 * 사이트 화면이 보내는 메시지. 어느 화면이 보냈는지와 값의 형식은 controller와 alerts가 확인한다.
 * senderFrame은 보낸 화면이 이동하면 null이 되므로 바로 읽는다.
 */
export function registerSiteIpc(
  autofill: AutofillController,
  alerts: Alerts<WebContents>,
  clicks: RoomClicks<WebContents>
): void {
  // 어느 화면의 어떤 키인지는 runPageKey가 확인한다.
  ipcMain.on(SITE_CHANNEL.pageKey, (event, key: unknown) => runPageKey(event.sender, key))
  ipcMain.on(SITE_CHANNEL.formFound, (event) => {
    void autofill.onFormFound(event.sender, event.senderFrame)
  })
  ipcMain.on(SITE_CHANNEL.formGone, (event) => {
    autofill.onFormGone(event.sender, event.senderFrame)
  })
  ipcMain.on(SITE_CHANNEL.submitted, (event, credential: unknown) => {
    void autofill.onSubmitted(event.sender, event.senderFrame, credential)
  })
  ipcMain.on(SITE_CHANNEL.alert, (event, message: unknown) => {
    alerts.receive(sourceOf(event), message)
  })
  ipcMain.on(SITE_CHANNEL.dismissAlert, (event, room: unknown) => {
    alerts.dismiss(sourceOf(event), room)
  })
  ipcMain.on(SITE_CHANNEL.clickReady, (event) => {
    const { sender } = event
    if (!alerts.isTrusted(sourceOf(event))) return
    if (clicks.ready(sender)) sender.once('did-navigate', () => clicks.left(sender))
  })
}
