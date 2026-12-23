"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const ACTION_CHANNEL = "ditto-browser-chrome:action";
const STATE_CHANNEL = "ditto-browser-chrome:state";

contextBridge.exposeInMainWorld("dittoBrowserChrome", {
  action: (payload) => ipcRenderer.invoke(ACTION_CHANNEL, payload),
  onState: (listener) => {
    if (typeof listener !== "function") return () => {};
    const handler = (_event, state) => {
      listener(state);
    };
    ipcRenderer.on(STATE_CHANNEL, handler);
    return () => {
      ipcRenderer.removeListener(STATE_CHANNEL, handler);
    };
  },
});
