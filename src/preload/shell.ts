// 앱 화면(React)용 preload. 화면에 노출할 API(window.hub)는 여기에만 둔다.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { SHELL_CHANNEL, SHELL_EVENT, type ShellApi } from '../shared/ipc-shell'

/** event 객체는 화면에 넘기지 않는다. */
function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, value: T): void => callback(value)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const hub: ShellApi = {
  getState: () => ipcRenderer.invoke(SHELL_CHANNEL.getState),
  onStateChanged: (callback) => subscribe(SHELL_EVENT.stateChanged, callback),
  openSite: (siteId, url) => ipcRenderer.invoke(SHELL_CHANNEL.openSite, siteId, url),
  openAccountTab: (siteId, accountId) =>
    ipcRenderer.invoke(SHELL_CHANNEL.openAccountTab, siteId, accountId),
  goHome: () => ipcRenderer.invoke(SHELL_CHANNEL.goHome),
  activateTab: (tabId) => ipcRenderer.invoke(SHELL_CHANNEL.activateTab, tabId),
  closeTab: (tabId) => ipcRenderer.invoke(SHELL_CHANNEL.closeTab, tabId),
  dragTab: (tabId, step) => ipcRenderer.invoke(SHELL_CHANNEL.dragTab, tabId, step),
  placeTab: (id, before) => ipcRenderer.invoke(SHELL_CHANNEL.placeTab, id, before),
  onTabDrop: (callback) => subscribe(SHELL_EVENT.tabDrop, callback),
  navigate: (action) => ipcRenderer.invoke(SHELL_CHANNEL.navigate, action),
  submitAddress: (text) => ipcRenderer.invoke(SHELL_CHANNEL.submitAddress, text),
  findInPage: (text, step) => ipcRenderer.invoke(SHELL_CHANNEL.findInPage, text, step),
  stopFind: () => ipcRenderer.invoke(SHELL_CHANNEL.stopFind),
  onFindResult: (callback) => subscribe(SHELL_EVENT.findResult, callback),
  setContentBounds: (bounds) => ipcRenderer.invoke(SHELL_CHANNEL.setContentBounds, bounds),
  setOverlayOpen: (open) => ipcRenderer.invoke(SHELL_CHANNEL.setOverlayOpen, open),
  captureSite: () => ipcRenderer.invoke(SHELL_CHANNEL.captureSite),
  openSplit: (target) => ipcRenderer.invoke(SHELL_CHANNEL.openSplit, target),
  endSplit: (tabId) => ipcRenderer.invoke(SHELL_CHANNEL.endSplit, tabId),
  getReport: () => ipcRenderer.invoke(SHELL_CHANNEL.getReport),
  copyReport: (text) => ipcRenderer.invoke(SHELL_CHANNEL.copyReport, text),
  saveScreen: (request) => ipcRenderer.invoke(SHELL_CHANNEL.saveScreen, request),
  removeScreen: (screenId) => ipcRenderer.invoke(SHELL_CHANNEL.removeScreen, screenId),
  openScreen: (screenId) => ipcRenderer.invoke(SHELL_CHANNEL.openScreen, screenId),
  openCounterpart: (tabId, siteId, expectedUrl) =>
    ipcRenderer.invoke(SHELL_CHANNEL.openCounterpart, tabId, siteId, expectedUrl),
  setPaneBounds: (left, right) => ipcRenderer.invoke(SHELL_CHANNEL.setPaneBounds, left, right),
  takeCapture: () => ipcRenderer.invoke(SHELL_CHANNEL.takeCapture),
  copyCapture: (png) => ipcRenderer.invoke(SHELL_CHANNEL.copyCapture, png),
  saveCapture: (png) => ipcRenderer.invoke(SHELL_CHANNEL.saveCapture, png),
  getTheme: () => ipcRenderer.invoke(SHELL_CHANNEL.getTheme),
  setTheme: (theme) => ipcRenderer.invoke(SHELL_CHANNEL.setTheme, theme),
  setChatSite: (siteId) => ipcRenderer.invoke(SHELL_CHANNEL.setChatSite, siteId),
  createSite: (input) => ipcRenderer.invoke(SHELL_CHANNEL.createSite, input),
  updateSite: (id, input, options) =>
    ipcRenderer.invoke(SHELL_CHANNEL.updateSite, id, input, options),
  deleteSite: (id) => ipcRenderer.invoke(SHELL_CHANNEL.deleteSite, id),
  reorderSites: (ids) => ipcRenderer.invoke(SHELL_CHANNEL.reorderSites, ids),
  listBookmarks: () => ipcRenderer.invoke(SHELL_CHANNEL.listBookmarks),
  importBookmarks: (urls, target) =>
    ipcRenderer.invoke(SHELL_CHANNEL.importBookmarks, urls, target),
  hasAccounts: (siteId) => ipcRenderer.invoke(SHELL_CHANNEL.hasAccounts, siteId),
  fillAccount: (accountId) => ipcRenderer.invoke(SHELL_CHANNEL.fillAccount, accountId),
  listAccounts: (siteId) => ipcRenderer.invoke(SHELL_CHANNEL.listAccounts, siteId),
  saveAccount: (input) => ipcRenderer.invoke(SHELL_CHANNEL.saveAccount, input),
  deleteAccount: (accountId) => ipcRenderer.invoke(SHELL_CHANNEL.deleteAccount, accountId),
  copyUsername: (accountId) => ipcRenderer.invoke(SHELL_CHANNEL.copyUsername, accountId),
  copyPassword: (accountId) => ipcRenderer.invoke(SHELL_CHANNEL.copyPassword, accountId),
  dismissAccountChoice: () => ipcRenderer.invoke(SHELL_CHANNEL.dismissAccountChoice),
  answerSavePrompt: (promptId, save) =>
    ipcRenderer.invoke(SHELL_CHANNEL.answerSavePrompt, promptId, save),
  dismissNotice: () => ipcRenderer.invoke(SHELL_CHANNEL.dismissNotice),
  onShortcut: (callback) => subscribe(SHELL_EVENT.shortcut, callback),
  getUpdateStatus: () => ipcRenderer.invoke(SHELL_CHANNEL.getUpdateStatus),
  onUpdateStatus: (callback) => subscribe(SHELL_EVENT.updateStatus, callback),
  checkForUpdate: () => ipcRenderer.invoke(SHELL_CHANNEL.checkForUpdate),
  exportSites: () => ipcRenderer.invoke(SHELL_CHANNEL.exportSites),
  importSites: () => ipcRenderer.invoke(SHELL_CHANNEL.importSites),
  getAutoStart: () => ipcRenderer.invoke(SHELL_CHANNEL.getAutoStart),
  setAutoStart: (enabled) => ipcRenderer.invoke(SHELL_CHANNEL.setAutoStart, enabled),
  getAgentStatus: () => ipcRenderer.invoke(SHELL_CHANNEL.getAgentStatus),
  setAgentControl: (enabled) => ipcRenderer.invoke(SHELL_CHANNEL.setAgentControl, enabled),
  resumeAgent: () => ipcRenderer.invoke(SHELL_CHANNEL.resumeAgent),
  copyAgentCommand: () => ipcRenderer.invoke(SHELL_CHANNEL.copyAgentCommand),
  getDownloads: () => ipcRenderer.invoke(SHELL_CHANNEL.getDownloads),
  onDownloads: (callback) => subscribe(SHELL_EVENT.downloads, callback),
  cancelDownload: (id) => ipcRenderer.invoke(SHELL_CHANNEL.cancelDownload, id),
  openDownload: (id) => ipcRenderer.invoke(SHELL_CHANNEL.openDownload, id),
  showDownload: (id) => ipcRenderer.invoke(SHELL_CHANNEL.showDownload, id),
  getDownloadThumbnail: (id) => ipcRenderer.invoke(SHELL_CHANNEL.getDownloadThumbnail, id),
  clearDownloads: () => ipcRenderer.invoke(SHELL_CHANNEL.clearDownloads),
  getNotifications: () => ipcRenderer.invoke(SHELL_CHANNEL.getNotifications),
  onNotifications: (callback) => subscribe(SHELL_EVENT.notifications, callback),
  clearNotifications: () => ipcRenderer.invoke(SHELL_CHANNEL.clearNotifications),
  getAlerts: () => ipcRenderer.invoke(SHELL_CHANNEL.getAlerts),
  setAlerts: (alerts) => ipcRenderer.invoke(SHELL_CHANNEL.setAlerts, alerts),
  previewAlert: () => ipcRenderer.invoke(SHELL_CHANNEL.previewAlert),
  downloadUpdate: () => ipcRenderer.invoke(SHELL_CHANNEL.downloadUpdate),
  installUpdate: () => ipcRenderer.invoke(SHELL_CHANNEL.installUpdate)
}

contextBridge.exposeInMainWorld('hub', hub)
