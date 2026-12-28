// 알림 창용 preload.
import { contextBridge, ipcRenderer } from 'electron'
import { TOAST_CHANNEL, type ToastApi, type ToastState } from '../shared/ipc-toast'

const toast: ToastApi = {
  ready: () => ipcRenderer.send(TOAST_CHANNEL.ready),
  open: (id) => ipcRenderer.send(TOAST_CHANNEL.open, id),
  close: (id, stamp) => ipcRenderer.send(TOAST_CHANNEL.close, id, stamp),
  onState: (callback) => {
    ipcRenderer.on(TOAST_CHANNEL.state, (_event, state: ToastState) => callback(state))
  }
}

contextBridge.exposeInMainWorld('toast', toast)
