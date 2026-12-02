const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pin", {
  call: (action, payload) => ipcRenderer.invoke("suishi:pin", action, payload),
});
