import { observeAgentPaint } from "./agentPaint"
import { contextBridge, ipcRenderer } from "electron"
import type { IpcRendererEvent } from "electron"
import { BROWSER_SIGN_IN_PROVIDERS } from "./browserSignInProviders"
import { capabilitiesBridge } from "./capabilitiesPreload"
import { identityBridge } from "./identity/preload"
import { computerLivePreload } from "./preloadComputerLive"
import { computerKillSwitchPreload } from "./preloadComputerKillSwitch"
import { computerPermissionsPreload } from "./preloadComputerPermissions"
import { computerRelayPreload } from "./preloadComputerRelay"
import { edgeNodePreload } from "./preloadEdgeNode"
import { macRunnerPreload } from "./preloadMacRunner"
import { egressTunnelPreload } from "./preloadEgressTunnel"
import { localBrowserPreload } from "./preloadLocalBrowser"
import { securityKeyBridgePreload } from "./preloadSecurityKeyBridge"
import { localWalletPreload } from "./preloadLocalWallet"
import { gammaWalletPreload } from "./preloadGammaWallet"
import { plaidLocalPreload } from "./preloadPlaidLocal"
import { agentTraceBackupPreload } from "./preloadAgentTraceBackup"
import { xLocalAuthPreload } from "./preloadXLocalAuth"
import { xWritePreload } from "./preloadXWrite"
import { instagramLocalAuthPreload } from "./preloadInstagramLocalAuth"
import { instagramWritePreload } from "./preloadInstagramWrite"

type DesktopCommand = "new-chat" | "settings"
type ExternalOpenResult = { ok: true } | { error: string; ok: false }
type AuthSessionClearResult = { ok: true } | { error: string; ok: false }
type SmokeHookResult = { ok: true } | { error: string; ok: false }

declare const __DITTO_DESKTOP_RELEASE_CHANNEL__: string | undefined

const desktopReleaseChannel =
  (typeof process !== "undefined"
    ? (process.env?.DITTO_DESKTOP_RELEASE_CHANNEL ??
      process.env?.DITTO_DESKTOP_CHANNEL)
    : undefined) ||
  (typeof __DITTO_DESKTOP_RELEASE_CHANNEL__ === "string"
    ? __DITTO_DESKTOP_RELEASE_CHANNEL__
    : "") ||
  "production"

ipcRenderer.once("desktop:observe-agent-paint", () => {
  observeAgentPaint((sample) => {
    void ipcRenderer.invoke("desktop:agent-paint", sample).catch(() => {})
  })
})

const DESKTOP_COMMANDS = new Set<DesktopCommand>(["new-chat", "settings"])

// FullApp can finish mounting after did-finish-load on a cold window.
// Retain just the latest navigation until the renderer is listening.
const commandHandlers = new Set<(command: DesktopCommand) => void>()
let pendingCommand: DesktopCommand | undefined
ipcRenderer.on(
  "desktop:command",
  (_event: IpcRendererEvent, value: unknown) => {
    if (
      typeof value !== "string" ||
      !DESKTOP_COMMANDS.has(value as DesktopCommand)
    )
      return
    const command = value as DesktopCommand
    if (!commandHandlers.size) pendingCommand = command
    else for (const handler of commandHandlers) handler(command)
  }
)

contextBridge.exposeInMainWorld("dittoDesktop", {
  platform: "electron",
  releaseChannel: desktopReleaseChannel,
  capabilities: capabilitiesBridge,
  identity: identityBridge,
  channels: {
    setMessagesPermission: (kind: "read" | "send", enabled: boolean) =>
      channelCall("messages-permission", "imessage", kind, enabled),
    messagesSettings: () => channelCall("messages-settings", "imessage"),
    ...(process.platform === "darwin"
      ? { slackSettings: () => channelCall("messages-settings", "slack") }
      : {}),
    channelStatus: (service: string) => channelCall("status", service),
    channelAccounts: (service: string) => channelCall("accounts", service),
    channelSetMultiAccount: (enabled: boolean) =>
      channelCall("set-multi-account", Boolean(enabled)),
    channelConversations: (service: string, accountId?: string) =>
      channelCall("conversations", service, accountId),
    channelMessages: (
      service: string,
      id: string,
      limit: number,
      beforeId?: string,
      accountId?: string
    ) => channelCall("messages", service, id, limit, beforeId, accountId),
    channelSearch: (
      service: string,
      query: string,
      options?: { accountId?: string; channelId?: string; limit?: number }
    ) => channelCall("search", service, query, options),
    channelFiles: (
      service: string,
      options?: {
        accountId?: string
        channelId?: string
        downloadedOnly?: boolean
        limit?: number
      }
    ) => channelCall("files", service, options),
    channelLogin: (
      service: string,
      options?: { addAccount?: boolean; method?: "google" | "qr" | "web" }
    ) => channelCall("login", service, options),
    channelCancelLogin: (service: string) =>
      channelCall("cancel-login", service),
    channelLogout: (service: string, accountId?: string) =>
      channelCall("logout", service, accountId),
    channelSend: (
      service: string,
      id: string,
      text: string,
      handle: string | undefined,
      actionId: string,
      accountId: string,
      options?: {
        guildId?: string
        replyToId?: string
        attachments?: {
          name: string
          bytes: Uint8Array
          contentType?: string
        }[]
      }
    ) =>
      channelCall(
        "send",
        service,
        id,
        text,
        actionId,
        accountId,
        handle,
        options
      ),
    channelEdit: (
      service: string,
      id: string,
      messageId: string,
      text: string,
      accountId: string,
      guildId?: string
    ) => channelCall("edit", service, id, messageId, text, accountId, guildId),
    channelDelete: (
      service: string,
      id: string,
      messageId: string,
      accountId: string,
      guildId?: string
    ) => channelCall("delete", service, id, messageId, accountId, guildId),
    channelReact: (
      service: string,
      id: string,
      messageId: string,
      emoji: string,
      remove: boolean,
      accountId: string,
      guildId?: string
    ) =>
      channelCall(
        "react",
        service,
        id,
        messageId,
        emoji,
        remove,
        accountId,
        guildId
      ),
    channelPins: (service: string, id: string, accountId?: string) =>
      channelCall("pins", service, id, accountId),
    channelPin: (
      service: string,
      id: string,
      messageId: string,
      pinned: boolean,
      accountId: string,
      guildId?: string
    ) => channelCall("pin", service, id, messageId, pinned, accountId, guildId),
    channelTyping: (
      service: string,
      id: string,
      accountId: string,
      guildId?: string
    ) => channelCall("typing", service, id, accountId, guildId),
    channelAck: (
      service: string,
      id: string,
      messageId: string,
      accountId: string
    ) => channelCall("ack", service, id, messageId, accountId),
    channelMembers: (
      service: string,
      id: string,
      guildId?: string,
      query?: string,
      limit?: number,
      accountId?: string
    ) => channelCall("members", service, id, guildId, query, limit, accountId),
    channelFriends: (service: string, accountId?: string) =>
      channelCall("friends", service, accountId),
    channelOpenDm: (service: string, userId: string, accountId: string) =>
      channelCall("open-dm", service, userId, accountId),
    channelCreateThread: (
      service: string,
      id: string,
      name: string,
      messageId: string | undefined,
      accountId: string,
      guildId?: string
    ) =>
      channelCall(
        "create-thread",
        service,
        id,
        name,
        messageId,
        accountId,
        guildId
      ),
    channelEmojis: (service: string, guildId?: string, accountId?: string) =>
      channelCall("emojis", service, guildId, accountId),
    channelRefreshAttachments: (
      service: string,
      urls: string[],
      accountId?: string,
      channelId?: string,
      messageId?: string
    ) =>
      channelCall(
        "refresh-attachments",
        service,
        urls,
        accountId,
        channelId,
        messageId
      ),
    channelFetchAttachment: (
      service: string,
      url: string,
      accountId?: string,
      channelId?: string,
      messageId?: string
    ) =>
      channelCall(
        "fetch-attachment",
        service,
        url,
        accountId,
        channelId,
        messageId
      ),
    createPacket: (service: string, id: string, accountId?: string) =>
      channelCall("packet", service, id, accountId),
    chatSyncStatus: (uid: string) => syncCall("status", uid),
    chatSyncPrepare: (uid: string) => syncCall("prepare", uid),
    chatSyncSelect: (
      uid: string,
      service: string,
      id: string,
      enabled: boolean,
      accountId?: string
    ) => syncCall("select", uid, service, id, enabled, accountId),
    chatSyncAccount: (
      uid: string,
      service: string,
      accountId: string,
      enabled: boolean
    ) => syncCall("account", uid, service, accountId, enabled),
    chatSyncTouch: (
      uid: string,
      service: string,
      id: string,
      accountId?: string,
      options?: { refreshCatalog?: boolean; force?: boolean }
    ) => syncCall("touch", uid, service, id, accountId, options),
    chatSyncCatalogAck: (uid: string, key: string, catalogDigest: string) =>
      syncCall("catalog-ack", uid, key, catalogDigest),
    chatSyncRegistered: (uid: string, key: string, receipt: unknown) =>
      syncCall("registered", uid, key, receipt),
    chatSyncAck: (uid: string, key: string, receipt: unknown) =>
      syncCall("ack", uid, key, receipt),
    chatSyncPaused: (uid: string, key: string) => syncCall("paused", uid, key),
    chatSyncFailed: (
      uid: string,
      key: string,
      detail?: { reason?: string; code?: string; status?: number }
    ) => syncCall("failed", uid, key, detail),
    channelRelayLink: (uid: string, token: string, apiBase: string) =>
      relayCall("link", uid, token, apiBase),
    channelRelayUnlink: (uid?: string) =>
      typeof uid === "string" && uid
        ? relayCall("unlink", uid)
        : relayCall("unlink"),
    channelRelayStatus: (uid?: string) =>
      typeof uid === "string" && uid
        ? relayCall("status", uid)
        : relayCall("status"),
    connectorGrantsSetEnabled: (enabled: boolean) =>
      grantsCall("set-enabled", Boolean(enabled)),
    connectorGrantsList: (uids: string[]) =>
      grantsCall("list", Array.isArray(uids) ? uids.slice(0, 64) : []),
    connectorGrant: (service: string, uid: string) =>
      grantsCall("grant", service, uid),
    connectorRevoke: (service: string, uid: string) =>
      grantsCall("revoke", service, uid),
    onChannelEvent(callback: (event: unknown) => void) {
      const listener = (_event: IpcRendererEvent, value: unknown) =>
        callback(value)
      ipcRenderer.on("desktop:channel-event", listener)
      return () => ipcRenderer.removeListener("desktop:channel-event", listener)
    },
  },
  computerLive: computerLivePreload,
  computerLocalPolicy: computerKillSwitchPreload,
  computerPermissions: computerPermissionsPreload,
  computerRelay: computerRelayPreload,
  localBrowser: localBrowserPreload,
  edgeNode: edgeNodePreload,
  macRunner: macRunnerPreload,
  egressTunnel: egressTunnelPreload,
  googleMessages: {
    supportsWebPairing: true,
    setSending: (id: string, enabled: boolean) =>
      ipcRenderer.invoke("desktop:google-messages-sending", id, enabled),
    openPrivateWindow: () =>
      ipcRenderer.invoke("desktop:google-messages-window"),
    signIn: () => ipcRenderer.invoke("desktop:google-messages-sign-in"),
    cancelSignIn: () =>
      ipcRenderer.invoke("desktop:google-messages-sign-in-cancel"),
  },
  securityKeyBridge: securityKeyBridgePreload,
  plaidLocal: plaidLocalPreload,
  agentTraceBackup: agentTraceBackupPreload,
  oauth: {
    authorize: (options: {
      authorizationUrl: string
      redirectUri: string
      flowId?: string
      mode?: "popup" | "system-browser"
      fallbackToPopup?: boolean
    }) => ipcRenderer.invoke("desktop:oauth-authorize", options),
    cancel: (flowId?: string) =>
      ipcRenderer.invoke("desktop:oauth-authorize-cancel", flowId),
  },
  xLocalAuth: xLocalAuthPreload,
  xWrite: xWritePreload,
  instagramLocalAuth: instagramLocalAuthPreload,
  instagramWrite: instagramWritePreload,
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
    // No-sign-in gamma path (DITTO-2803): a separate payment hotkey that
    // signs btauth/1 requests to allowlisted Ditto Router routes only
    // (gammaWallet.ts). It never signs sign-in challenges or transactions.
    gammaWallet: gammaWalletPreload,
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
  // "Let Ditto start coding sessions on this computer". Channel names repeat
  // sessionStart.ts: preload must not import main code.
  sessionStart: {
    setFleetGrant: (uid: string, grant: unknown) =>
      ipcRenderer.invoke(
        "desktop:session-start",
        "set-fleet-grant",
        uid,
        grant
      ),
    status: (uid: string) =>
      ipcRenderer.invoke("desktop:session-start", "status", uid),
    setEnabled: (uid: string, enabled: boolean) =>
      ipcRenderer.invoke("desktop:session-start", "set-enabled", uid, enabled),
    refresh: (uid: string) =>
      ipcRenderer.invoke("desktop:session-start", "refresh", uid),
    setPermissionMode: (uid: string, mode: string) =>
      ipcRenderer.invoke(
        "desktop:session-start",
        "set-permission-mode",
        uid,
        mode
      ),
    addProject: (uid: string) =>
      ipcRenderer.invoke("desktop:session-start", "add-project", uid),
    removeProject: (uid: string, projectPath: string) =>
      ipcRenderer.invoke(
        "desktop:session-start",
        "remove-project",
        uid,
        projectPath
      ),
    stop: (uid: string, requestId: string) =>
      ipcRenderer.invoke("desktop:session-start", "stop", uid, requestId),
    onEvent(callback: (event: unknown) => void) {
      const listener = (_event: IpcRendererEvent, value: unknown) =>
        callback(value)
      ipcRenderer.on("desktop:session-start-event", listener)
      return () =>
        ipcRenderer.removeListener("desktop:session-start-event", listener)
    },
  },
  legacyImport: {
    inspect: (uid: string) =>
      ipcRenderer.invoke("desktop:legacy-import", "inspect", uid),
    schedule: (uid: string, reviewID: string) =>
      ipcRenderer.invoke("desktop:legacy-import", "schedule", uid, reviewID),
    restart: () => ipcRenderer.invoke("desktop:legacy-import", "restart"),
  },
  // Software update state for the sidebar button. `state()` also subscribes
  // this page to `onState`; until a page subscribes, Ditto uses its native
  // dialogs. Channel names repeat update.ts: preload must not import main code.
  updates: {
    state: () => ipcRenderer.invoke("desktop:update", "state"),
    check: () => ipcRenderer.invoke("desktop:update", "check"),
    download: () => ipcRenderer.invoke("desktop:update", "download"),
    install: () => ipcRenderer.invoke("desktop:update", "install"),
    setAutoUpdateWhenIdle: (enabled: boolean) =>
      ipcRenderer.invoke(
        "desktop:update",
        "set-auto-update-when-idle",
        Boolean(enabled)
      ),
    onState(callback: (state: unknown) => void) {
      const listener = (_event: IpcRendererEvent, value: unknown) =>
        callback(value)
      ipcRenderer.on("desktop:update-state", listener)
      return () => ipcRenderer.removeListener("desktop:update-state", listener)
    },
  },
  openPasskeySettings: (): Promise<boolean> =>
    ipcRenderer.invoke("desktop:passkey-settings"),
  /** Open one chat in a window of its own (focuses it if already open). */
  openThreadWindow: (threadId: string): Promise<boolean> =>
    ipcRenderer.invoke("desktop:open-thread-window", threadId),
  openExternal(url: string): Promise<ExternalOpenResult> {
    return ipcRenderer.invoke("desktop:open-external", url)
  },
  oauthLoopback: {
    start: (
      apiBase: string
    ): Promise<{ ok: true; port: number } | { error: string; ok: false }> =>
      ipcRenderer.invoke("desktop:oauth-loopback-start", apiBase),
    expect: (
      port: number,
      state: string
    ): Promise<{ ok: true } | { error: string; ok: false }> =>
      ipcRenderer.invoke("desktop:oauth-loopback-expect", port, state),
    stop: (port: number): Promise<unknown> =>
      ipcRenderer.invoke("desktop:oauth-loopback-stop", port),
  },
  clearAuthSession(): Promise<AuthSessionClearResult> {
    return ipcRenderer.invoke("desktop:clear-auth-session")
  },
  persistWindowStateForSmoke(): Promise<SmokeHookResult> {
    return ipcRenderer.invoke("desktop:smoke-persist-window-state")
  },
  onCommand(callback: (command: DesktopCommand) => void): () => void {
    commandHandlers.add(callback)
    if (pendingCommand) {
      const command = pendingCommand
      pendingCommand = undefined
      callback(command)
    }
    return () => {
      commandHandlers.delete(callback)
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
async function grantsCall(method: string, ...args: unknown[]) {
  return unwrapChannel(
    await ipcRenderer.invoke("desktop:connector-grants", method, ...args)
  )
}
async function relayCall(method: string, ...args: unknown[]) {
  return unwrapChannel(
    await ipcRenderer.invoke("desktop:channel-relay", method, ...args)
  )
}
function unwrapChannel(
  result: { ok: boolean; value?: unknown; message?: string },
  sending = false
) {
  if (!result?.ok)
    throw new Error(
      typeof result?.message === "string" && result.message.trim()
        ? result.message
        : sending
          ? "Check the latest messages before retrying this send."
          : "Check this local connection and try again."
    )
  return result.value
}
