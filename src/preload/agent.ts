// AI 창의 띠용 preload.
import { contextBridge, ipcRenderer } from 'electron'
import { AGENT_CHANNEL, type AgentBarApi, type AgentBarState } from '../shared/ipc-agent'

const agent: AgentBarApi = {
  ready: () => ipcRenderer.send(AGENT_CHANNEL.ready),
  stop: () => ipcRenderer.send(AGENT_CHANNEL.stop),
  resume: () => ipcRenderer.send(AGENT_CHANNEL.resume),
  allow: (blocked) => ipcRenderer.send(AGENT_CHANNEL.allow, blocked),
  onState: (callback) => {
    ipcRenderer.on(AGENT_CHANNEL.state, (_event, state: AgentBarState) => callback(state))
  }
}

contextBridge.exposeInMainWorld('agent', agent)
