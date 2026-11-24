import { contextBridge, ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"
import { BROWSER_SIGN_IN_PROVIDERS } from "./browserSignInProviders"
import { capabilitiesBridge } from "./capabilitiesPreload"
import { identityBridge } from "./identity/preload"
import { computerLivePreload } from "./preloadComputerLive"
import { edgeNodePreload } from "./preloadEdgeNode"
import { egressTunnelPreload } from "./preloadEgressTunnel"
import { localWalletPreload } from "./preloadLocalWallet"

type DesktopCommand = "new-chat" | "settings"
type ExternalOpenResult = { ok: true } | { error: string; ok: false }
type AuthSessionClearResult = { ok: true } | { error: string; ok: false }
type SmokeHookResult = { ok: true } | { error: string; ok: false }

const DESKTOP_COMMANDS = new Set<DesktopCommand>(["new-chat", "settings"])

contextBridge.exposeInMainWorld("dittoDesktop", {
  platform: "electron",
  capabilities: capabilitiesBridge,
  identity: identityBridge,
  channels: {
    messagesSettings: () => channelCall("messages-settings", "imessage"),
    channelStatus: (service: string) => channelCall("status", service),
    channelConversations: (service: string) =>
      channelCall("conversations", service),
    channelMessages: (service: string, id: string, limit: number) =>
      channelCall("messages", service, id, limit),
    channelLogin: (service: string) => channelCall("login", service),
    channelCancelLogin: (service: string) =>
      channelCall("cancel-login", service),
    channelLogout: (service: string) => channelCall("logout", service),
    channelSend: (
      service: string,
      id: string,
      text: string,
      handle: string | undefined,
      actionId: string,
      accountId: string
    ) => channelCall("send", service, id, text, actionId, accountId, handle),
    createPacket: (service: string, id: string) =>
      channelCall("packet", service, id),
    chatSyncStatus: (uid: string) => syncCall("status", uid),
    chatSyncPrepare: (uid: string) => syncCall("prepare", uid),
    chatSyncSelect: (
      uid: string,
      service: string,
      id: string,
      enabled: boolean
    ) => syncCall("select", uid, service, id, enabled),
    chatSyncRegistered: (uid: string, key: string, receipt: unknown) =>
      syncCall("registered", uid, key, receipt),
    chatSyncAck: (uid: string, key: string, receipt: unknown) =>
      syncCall("ack", uid, key, receipt),
    chatSyncPaused: (uid: string, key: string) => syncCall("paused", uid, key),
    chatSyncFailed: (uid: string, key: string) => syncCall("failed", uid, key),
    onChannelEvent(callback: (event: unknown) => void) {
      const listener = (_event: IpcRendererEvent, value: unknown) =>
        callback(value)
      ipcRenderer.on("desktop:channel-event", listener)
      return () => ipcRenderer.removeListener("desktop:channel-event", listener)
    },
  },
  computerLive: computerLivePreload,
  edgeNode: edgeNodePreload,
  egressTunnel: egressTunnelPreload,
  auth: {
    dittoSignIn: (options: { pairingCode: string }) =>
      ipcRenderer.invoke("desktop:ditto-sign-in", {
        pairingCode: String(options.pairingCode),
      }),
    cancelDittoSignIn: () => ipcRenderer.invoke("desktop:ditto-sign-in-cancel"),
    browserSignInProviders: Object.keys(BROWSER_SIGN_IN_PROVIDERS),
    browserSignIn: (options: { provider: string; pairingCode: string }) =>
      ipcRenderer.invoke("desktop:browser-sign-in", {
        provider: String(options.provider),
        pairingCode: String(options.pairingCode),
      }),
    cancelBrowserSignIn: () =>
      ipcRenderer.invoke("desktop:browser-sign-in-cancel"),
    // Renderer bundles from desktop 3.5.3, still in a service worker cache,
    // call these and read Google's tokens directly.
    googleSignIn: async (options: { pairingCode: string }) => {
      const result = await ipcRenderer.invoke("desktop:browser-sign-in", {
        provider: "google",
        pairingCode: String(options.pairingCode),
      })
      if (!result?.ok) return result
      const credential = JSON.parse(result.credential) as {
        idToken?: string
        accessToken?: string
      }
      return {
        ok: true,
        idToken: credential.idToken,
        accessToken: credential.accessToken,
      }
    },
    cancelGoogleSignIn: () =>
      ipcRenderer.invoke("desktop:browser-sign-in-cancel"),
  },
  bittensor: {
    // Resolves false when the lookup fails or the shell predates it.
    btcliAvailable: async (): Promise<boolean> => {
      const result = await ipcRenderer.invoke("desktop:bittensor-btcli")
      return result?.ok === true && result.available === true
    },
    // Desktop instant start: a key on this computer that signs Ditto
    // sign-in challenges and nothing else (localWallet.ts).
    localWallet: localWalletPreload,
  },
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
  legacyImport: {
    inspect: (uid: string) =>
      ipcRenderer.invoke("desktop:legacy-import", "inspect", uid),
    schedule: (uid: string, reviewID: string) =>
      ipcRenderer.invoke("desktop:legacy-import", "schedule", uid, reviewID),
    restart: () => ipcRenderer.invoke("desktop:legacy-import", "restart"),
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

async function channelCall(method: string, ...args: unknown[]) {
  return unwrapChannel(
    await ipcRenderer.invoke("desktop:channels", method, ...args),
    method === "send"
  )
}
async function syncCall(method: string, ...args: unknown[]) {
  return unwrapChannel(
    await ipcRenderer.invoke("desktop:chat-sync", method, ...args)
  )
}
function unwrapChannel(
  result: { ok: boolean; value?: unknown },
  sending = false
) {
  if (!result?.ok)
    throw new Error(
      sending
        ? "Check the latest messages before retrying this send."
        : "Check this local connection and try again."
    )
  return result.value
}
