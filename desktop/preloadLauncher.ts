import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"
import type {
  LauncherAppEvent,
  LauncherChats,
  LauncherDictation,
  LauncherPreferences,
  LauncherResult,
  LauncherSettings,
  LauncherSnapshot,
} from "./launcher/model"

// Repeated from launcher/model.ts: a value both preloads import would become a
// shared chunk, and a sandboxed preload cannot load one.
export const LAUNCHER_APP_CHANNEL = "desktop:launcher"
export const LAUNCHER_APP_EVENT = "desktop:launcher-event"

const invoke = (operation: string, value?: unknown) =>
  ipcRenderer.invoke(LAUNCHER_APP_CHANNEL, operation, value)

/** The signed-in window's side of the launcher bar (see launcher/launcher.ts). */
export const launcherPreload = Object.freeze({
  ready: () => invoke("ready"),
  publish: (snapshot: LauncherSnapshot | null) => invoke("publish", snapshot),
  results: (query: string, results: LauncherResult[]) =>
    invoke("results", { query: String(query), results }),
  chats: (chats: LauncherChats) => invoke("chats", chats),
  dictation: (dictation: LauncherDictation) => invoke("dictation", dictation),
  promptDone: (id: string, sent: boolean, reason?: string) =>
    invoke("prompt-done", { id: String(id), sent: sent === true, reason }),
  /** `index` is null when no box fits, and absent when that is unknown. */
  fieldPicked: (id: string, index?: number | null) =>
    invoke("field-picked", { id: String(id), index }),
  preferences: (): Promise<LauncherPreferences | false> =>
    invoke("preferences"),
  configure: (
    patch: Partial<LauncherSettings>
  ): Promise<LauncherPreferences | false> => invoke("configure", patch),
  openKeyboardSettings: () => invoke("keyboard-settings"),
  onEvent(callback: (event: LauncherAppEvent) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: LauncherAppEvent) =>
      callback(value)
    ipcRenderer.on(LAUNCHER_APP_EVENT, listener)
    return () => ipcRenderer.off(LAUNCHER_APP_EVENT, listener)
  },
})
