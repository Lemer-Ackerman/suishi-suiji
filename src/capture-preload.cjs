const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("capture", {
  call: (action, payload) =>
    ipcRenderer.invoke("suishi:capture", action, payload),
});
