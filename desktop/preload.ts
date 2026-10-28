import { contextBridge, ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

type DesktopCommand = "new-chat" | "settings"
type ExternalOpenResult = { ok: true } | { error: string; ok: false }
type AuthSessionClearResult = { ok: true } | { error: string; ok: false }
type SmokeHookResult = { ok: true } | { error: string; ok: false }

const DESKTOP_COMMANDS = new Set<DesktopCommand>(["new-chat", "settings"])

contextBridge.exposeInMainWorld("dittoDesktop", {
  platform: "electron",
  local: {
    networkStatus: () => ipcRenderer.invoke("desktop:local", "network-status"),
    status: () => ipcRenderer.invoke("desktop:local", "status"),
    chooseWorkspace: () =>
      ipcRenderer.invoke("desktop:local", "choose-workspace"),
    run: (provider: string, prompt: string, sessionId?: string) =>
      ipcRenderer.invoke("desktop:local", "run", provider, prompt, sessionId),
    cancel: (id: number) => ipcRenderer.invoke("desktop:local", "cancel", id),
    onEvent(callback: (event: unknown) => void) {
      const listener = (_event: IpcRendererEvent, value: unknown) =>
        callback(value)
      ipcRenderer.on("desktop:local-event", listener)
      return () => ipcRenderer.removeListener("desktop:local-event", listener)
    },
  },
  openExternal(url: string): Promise<ExternalOpenResult> {
    return ipcRenderer.invoke("desktop:open-external", url)
  },
  clearAuthSession(): Promise<AuthSessionClearResult> {
    return ipcRenderer.invoke("desktop:clear-auth-session")
  },
  persistWindowStateForSmoke(): Promise<SmokeHookResult> {
    return ipcRenderer.invoke("desktop:smoke-persist-window-state")
  },
  onCommand(callback: (command: DesktopCommand) => void): () => void {
    const handler = (_event: IpcRendererEvent, command: unknown) => {
      if (
        typeof command === "string" &&
        DESKTOP_COMMANDS.has(command as DesktopCommand)
      ) {
        callback(command as DesktopCommand)
      }
    }

    ipcRenderer.on("desktop:command", handler)
    return () => {
      ipcRenderer.removeListener("desktop:command", handler)
    }
  },
})
