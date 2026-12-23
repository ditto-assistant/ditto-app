const { contextBridge, ipcRenderer } = require("electron");

const STATES = new Set([
  "connecting",
  "reconnecting",
  "listening",
  "thinking",
  "tool_calling",
  "speaking",
  "acting",
  "resume_unavailable",
  "error",
  "idle",
]);
const OVERLAY_ACTIONS = new Set([
  "toggle-mute",
  "stop",
  "restart",
  "toggle-computer-use",
  "toggle-camera",
  "focus-app",
  "approve",
  "decline",
]);

const commandListeners = new Set();
const mirrorListeners = new Set();
let latestMirrorState = null;

const dispatch = (command) => {
  for (const listener of commandListeners) listener(command);
};

ipcRenderer.on("ditto-live:command", (_event, command) => {
  if (["start", "stop", "mute", "unmute", "context_changed", "client_context"].includes(command?.type))
    dispatch(command);
});

ipcRenderer.on("ditto-live:mirror-state", (_event, snapshot) => {
  if (!snapshot || typeof snapshot !== "object") return;
  latestMirrorState = snapshot;
  for (const listener of mirrorListeners) listener(snapshot);
});

// Contract 2 in docs/ditto/live-mode.md + unified floating Pixel mirror bridge.
contextBridge.exposeInMainWorld("dittoLive", {
  diagnostic: (entry) => ipcRenderer.send("ditto-live:diagnostic", entry),
  session: () => ipcRenderer.invoke("ditto-live:session"),
  captureScreen: (opts) => ipcRenderer.invoke("ditto-live:capture", opts),
  frontmost: () => ipcRenderer.invoke("ditto-live:frontmost"),
  tool: (name, args) => ipcRenderer.invoke("ditto-live:tool", name, args),
  setState: (state) => {
    if (STATES.has(state)) ipcRenderer.send("ditto-live:state", state);
  },
  setInteractive: (interactive) => ipcRenderer.send("ditto-live:interactive", interactive === true),
  stop: (reason) =>
    ipcRenderer.send(
      "ditto-live:stop",
      typeof reason === "string" ? reason.slice(0, 200) : undefined,
    ),
  onCommand: (listener) => {
    const handler = (command) => listener(command);
    commandListeners.add(handler);
    return () => commandListeners.delete(handler);
  },
  onMirrorState: (listener) => {
    const handler = (snapshot) => listener(snapshot);
    mirrorListeners.add(handler);
    if (latestMirrorState) handler(latestMirrorState);
    return () => mirrorListeners.delete(handler);
  },
});

// Window chrome for aura.html only: dragging and unified live control actions.
contextBridge.exposeInMainWorld("dittoAura", {
  drag: (phase) => {
    if (["start", "move", "end"].includes(phase)) ipcRenderer.send("ditto-live:aura-drag", phase);
  },
  setMuted: (muted) => dispatch({ type: muted === true ? "mute" : "unmute" }),
  action: (action, approvalId) => {
    if (!OVERLAY_ACTIONS.has(action)) return;
    const id = typeof approvalId === "string" && approvalId ? approvalId.slice(0, 200) : undefined;
    ipcRenderer.send("ditto-live:overlay-action", action, id);
  },
});
