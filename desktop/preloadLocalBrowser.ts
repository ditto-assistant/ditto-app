import { ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"

// Channel names are repeated from localBrowser.ts: the preload bundle must not
// import main-process code.
const CHANNEL = "desktop:local-browser"
const EVENT_CHANNEL = "desktop:local-browser-event"
const IMPORT_PROGRESS_CHANNEL = "desktop:local-browser-import-progress"
const COMPANION_EVENT_CHANNEL = "desktop:local-browser-companion-event"
const DOCK_EVENT_CHANNEL = "desktop:local-browser-dock-event"
const SETTINGS_EVENT_CHANNEL = "desktop:local-browser-settings-event"

const invoke = (operation: string, ...args: unknown[]) =>
  ipcRenderer.invoke(CHANNEL, operation, ...args)

export const localBrowserPreload = Object.freeze({
  setAvailable: (available: boolean) =>
    invoke("set-available", Boolean(available)),
  status: () => invoke("status"),
  launcherStatus: () => invoke("launcher-status"),
  installLauncher: () => invoke("launcher-install"),
  uninstallLauncher: () => invoke("launcher-uninstall"),
  setEnabled: (enabled: boolean) => invoke("set-enabled", Boolean(enabled)),
  discover: () => invoke("discover"),
  launch: (options?: Record<string, unknown>) =>
    invoke("launch", options ?? {}),
  relaunch: (options?: Record<string, unknown>) =>
    invoke("relaunch", options ?? {}),
  stopAutomation: (reason?: string) => invoke("stop-automation", reason),
  close: () => invoke("close"),
  wipeProfile: () => invoke("wipe-profile"),
  getWindowBounds: (targetId?: string) => invoke("get-window-bounds", targetId),
  setWindowBounds: (bounds: Record<string, unknown>, targetId?: string) =>
    invoke("set-window-bounds", bounds, targetId),
  setWindowState: (
    state: "normal" | "minimized" | "fullscreen",
    targetId?: string
  ) => invoke("set-window-state", state, targetId),
  dockStatus: () => invoke("dock-status"),
  setDockEnabled: (enabled: boolean) =>
    invoke("dock-set-enabled", Boolean(enabled)),
  dockOpen: (options?: Record<string, unknown>) =>
    invoke("dock-open", options ?? {}),
  dockUndock: (options?: { persistPreference?: boolean }) =>
    invoke("dock-undock", options ?? {}),
  dockClose: () => invoke("dock-close"),
  dockChatSize: (mini: boolean) => invoke("dock-chat-size", Boolean(mini)),
  dockSetRect: (rect: Record<string, unknown>) => invoke("dock-set-rect", rect),
  dockSetInputFocus: (suppressed: boolean) =>
    invoke("dock-set-input-focus", Boolean(suppressed)),
  dockListTabs: () => invoke("dock-tabs"),
  dockNewTab: (url?: string) => invoke("dock-tab-new", url ?? ""),
  dockActivateTab: (targetId: string) => invoke("dock-tab-activate", targetId),
  dockCloseTab: (targetId?: string) => invoke("dock-tab-close", targetId ?? ""),
  dockNavigate: (url: string, targetId?: string) =>
    invoke("dock-navigate", url, targetId ?? ""),
  dockBack: (targetId?: string) => invoke("dock-back", targetId ?? ""),
  dockForward: (targetId?: string) => invoke("dock-forward", targetId ?? ""),
  dockReload: (targetId?: string) => invoke("dock-reload", targetId ?? ""),
  discoverImportProfiles: () => invoke("import-discover"),
  importStatus: () => invoke("import-status"),
  runImport: (request: Record<string, unknown>) =>
    invoke("import-run", request),
  clearImportedData: () => invoke("import-clear"),
  openExtensionInstallPage: (extensionId: string) =>
    invoke("import-open-extension", extensionId),
  openFullDiskAccessSettings: () => invoke("import-open-full-disk-access"),
  openFilesAndFoldersSettings: () => invoke("import-open-files-and-folders"),
  companionStatus: () => invoke("companion-status"),
  registerCompanionHost: (extensionId?: string) =>
    invoke("companion-register", extensionId ?? ""),
  unregisterCompanionHost: (opts?: { clearCustomExtensionId?: boolean }) =>
    invoke("companion-unregister", opts ?? {}),
  openCompanionInstallPage: (extensionId?: string) =>
    invoke("companion-open-install", extensionId ?? ""),
  companionTakeOver: (reason?: string) =>
    invoke("companion-take-over", reason ?? ""),
  companionHandBack: (note?: string) =>
    invoke("companion-hand-back", note ?? ""),
  listSiteSkills: () => invoke("site-skills-list"),
  listBrowsingIssues: () => invoke("browsing-issues"),
  getSettings: () => invoke("settings-get"),
  updateSettings: (patch: Record<string, unknown>) =>
    invoke("settings-update", patch),
  upsertSitePermission: (rule: Record<string, unknown>) =>
    invoke("settings-upsert-site", rule),
  removeSitePermission: (pattern: string) =>
    invoke("settings-remove-site", pattern),
  clearBrowsingHistory: () => invoke("settings-clear-history"),
  clearDownloadHistory: () => invoke("settings-clear-downloads"),
  clearBrowsingData: () => invoke("settings-clear-browsing-data"),
  pickDownloadDirectory: () => invoke("settings-pick-download-dir"),
  listExtensions: () => invoke("extensions-list"),
  loadUnpackedExtension: () => invoke("extensions-load-unpacked"),
  installWebStoreExtension: (extensionIdOrUrl: string) =>
    invoke("extensions-install-web-store", extensionIdOrUrl),
  openChromeWebStore: (extensionId?: string) =>
    invoke("extensions-open-web-store", extensionId ?? ""),
  removeExtension: (extensionId: string) =>
    invoke("extensions-remove", extensionId),
  listStagedDownloads: () => invoke("download-staging-list"),
  removeStagedDownload: (stagedId: string) =>
    invoke("download-staging-remove", stagedId),
  onStatus(callback: (status: unknown) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      callback(value)
    }
    ipcRenderer.on(EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, listener)
  },
  onImportProgress(callback: (progress: unknown) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      callback(value)
    }
    ipcRenderer.on(IMPORT_PROGRESS_CHANNEL, listener)
    return () => ipcRenderer.removeListener(IMPORT_PROGRESS_CHANNEL, listener)
  },
  onCompanionStatus(callback: (status: unknown) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      callback(value)
    }
    ipcRenderer.on(COMPANION_EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(COMPANION_EVENT_CHANNEL, listener)
  },
  onDockStatus(callback: (status: unknown) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      callback(value)
    }
    ipcRenderer.on(DOCK_EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(DOCK_EVENT_CHANNEL, listener)
  },
  onSettings(callback: (settings: unknown) => void): () => void {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      callback(value)
    }
    ipcRenderer.on(SETTINGS_EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(SETTINGS_EVENT_CHANNEL, listener)
  },
})
