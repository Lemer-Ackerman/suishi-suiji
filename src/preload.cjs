const { contextBridge, ipcRenderer, webUtils } = require("electron");
contextBridge.exposeInMainWorld("daynote", {
  importFiles: (files, payload) =>
    ipcRenderer.invoke("daynote:action", "attach-drop", {
      ...payload,
      paths: files.map((file) => webUtils.getPathForFile(file)),
    }),
  call: (action, payload) =>
    ipcRenderer.invoke("daynote:action", action, payload),
  onState: (callback) =>
    ipcRenderer.on("daynote:state", (_event, state) => callback(state)),
  onStatus: (callback) =>
    ipcRenderer.on("daynote:status", (_event, status) => callback(status)),
});
