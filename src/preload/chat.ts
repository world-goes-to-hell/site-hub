// 빠른 채팅의 버튼과 창 틀 화면용 preload.
import { contextBridge, ipcRenderer } from 'electron'
import { CHAT_CHANNEL, type ChatApi, type ChatState, type ChatSwirl } from '../shared/ipc-chat'

const chat: ChatApi = {
  ready: () => ipcRenderer.send(CHAT_CHANNEL.ready),
  toggle: () => ipcRenderer.send(CHAT_CHANNEL.toggle),
  openInTab: () => ipcRenderer.send(CHAT_CHANNEL.openInTab),
  move: (move) => ipcRenderer.send(CHAT_CHANNEL.move, move),
  resize: (move) => ipcRenderer.send(CHAT_CHANNEL.resize, move),
  resetSize: () => ipcRenderer.send(CHAT_CHANNEL.resetSize),
  onState: (callback) => {
    ipcRenderer.on(CHAT_CHANNEL.state, (_event, state: ChatState) => callback(state))
  },
  onSwirl: (callback) => {
    ipcRenderer.on(CHAT_CHANNEL.swirl, (_event, swirl: ChatSwirl) => callback(swirl))
  },
  swirled: (id) => ipcRenderer.send(CHAT_CHANNEL.swirled, id)
}

contextBridge.exposeInMainWorld('chat', chat)
