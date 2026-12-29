// Feigram 桌面版预加载桥（仅暴露白名单 IPC，渲染进程无 Node 权限）
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("feigramDesktop", {
  setBadge: (count) => ipcRenderer.send("badge", Number(count) || 0)
});
