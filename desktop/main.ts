import { showComputerPermissionPanel } from "./computerPermissionPanel"
import { registerLauncher } from "./launcher/launcher"
import type { ChatComputer } from "./launcher/openChat"
import { dialogParentWindow, openDittoWindows } from "./launcher/windows"
import {
  app,
  BrowserWindow,
  clipboard,
  components,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  powerMonitor,
  protocol,
  safeStorage,
  session,
  shell,
} from "electron"
import type { WebContents } from "electron"
import { createRequire } from "node:module"
import { readDeviceNetworkStatus } from "./transport/status"
import { installLegacyImport } from "./legacyImport"
import {
  registerDesktopCapabilities,
  type VideoAgentLike,
  type VideoServiceLike,
} from "./capabilities"
import { registerDesktopIdentity } from "./identity/register"
import { registerComputerLive } from "./computerLive"
import {
  type ComputerLocalPolicyLike,
  registerComputerKillSwitch,
} from "./computerKillSwitch"
import {
  composeComputerUseCapabilities,
  type ComputerServiceLike,
  type ComputerUseCapabilitiesSnapshot,
  registerComputerPermissions,
  SYSTEM_SETTINGS_PANES,
} from "./computerPermissions"
import {
  type ComputerRelayHandle,
  registerComputerRelay,
} from "./computerRelay"
import { bindBrowserChat, CHAT_FRAME, chatOptions } from "./browserChat"
import { type LocalBrowserHandle, registerLocalBrowser } from "./localBrowser"
import {
  registerSessionStart,
  type SessionStartHostConstructor,
} from "./sessionStart"
import {
  extractDittoBrowserLaunchUrlFromArgv,
  parseDittoBrowserLaunchUrl,
} from "./browserLauncher"
import { registerEdgeNode } from "./edgeNode"
import { registerMacRunnerSidecar } from "./macRunnerSidecar"
import { registerEgressTunnel } from "./egressTunnel"
import { registerSecurityKeyBridge } from "./securityKeyBridge"
import { btcliAvailable } from "./btcli"
import {
  cancelDiscordCaptcha,
  type DiscordCaptchaChallenge,
  solveDiscordCaptcha,
} from "./discordCaptcha"
import {
  cancelGoogleMessagesSignIn,
  signInToGoogleMessages,
} from "./googleMessagesSignIn"
import { GoogleMessagesSidecarManager } from "./googleMessagesSidecar"
import { GoogleMessagesWeb } from "./googleMessagesWeb"
import { GoogleMessagesWindow } from "./googleMessagesWindow"
import { GoogleMessagesVault } from "./googleMessagesVault"
import { LinkedInCdpDriver } from "./linkedinCdpDriver"
import {
  DesktopSessionPersistence,
  hashDesktopAccountUid,
} from "./desktopSessionPersistence"
import { teardownChatConnectorsForAccountChange } from "./accountSwitchConnectors"
import {
  handleMachineConnectorGrantsCall,
  MachineConnectorGrants,
} from "./machineConnectorGrants"
import { registerLocalWallet } from "./localWallet"
import { registerGammaWallet } from "./gammaWallet"
import { registerPlaidLocal } from "./plaidLocalService"
import { registerAgentTraceBackup } from "./agentTraces/service"
import { isPublicXSession } from "./xPublicProfile"
import { registerXLocalAuth } from "./xLocalAuth"
import { XBrowserReplyDriver } from "./xBrowserReply"
import { registerXWriteService } from "./xWriteService"
import { registerInstagramLocalAuth } from "./instagramLocalAuth"
import { registerInstagramWriteService } from "./instagramWriteService"
import { resolveDesktopApiBase } from "./identity/apiBase"
import {
  type BrowserSignInHandle,
  type DittoAuthSignInHandle,
  isBrowserSignInProvider,
  PAIRING_CODE_PATTERN,
  resolveDesktopAuthOrigin,
  resolveDesktopHostedAppOrigin,
  startBrowserSignIn,
  startDittoAuthSignIn,
} from "./browserSignIn"
import {
  BUNDLED_APP_SCHEME,
  BUNDLED_APP_SCHEME_PRIVILEGE,
  getDesktopURLOrigin,
  registerBundledRendererProtocol,
} from "./bundledRenderer"
import {
  type DesktopOAuthAuthorizeHandle,
  extractDesktopOAuthCallbackUrlFromArgv,
  parseDesktopOAuthCallbackUrl,
  startDesktopOAuthAuthorize,
} from "./oauthConnect"
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs"
import { dirname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import nativeColors from "../public/assets/brand-kit/themes-hex.json"
import { classifyChannelError } from "./channelErrors"
import {
  CLIPBOARD_READ_PROMPT_COPY,
  createClipboardReadConsent,
} from "./clipboardReadConsent"
import { formatAgentPaint } from "./agentPaint"
import { DesktopFileLogger, sanitizeDesktopLogValue } from "./logging"
import {
  type ActivityLeaseHandle,
  LocalActivityRegistry,
  SCHEDULED_SOCIAL_WRITE_MARGIN_MS,
} from "./localActivityRegistry"
import {
  expectOAuthLoopbackState,
  startOAuthLoopback,
  stopOAuthLoopback,
} from "./oauthLoopback"
import { installUnloadConfirmation } from "./unloadConfirmation"
import { installFeaturePauses } from "./installFeaturePauses"
import { type DesktopUpdaterHandle, installDesktopUpdater } from "./update"
import { isClosingForRestart } from "./updateRestart"
import {
  normalizeThreadWindowId,
  THREAD_WINDOW_MIN_SIZE,
  THREAD_WINDOW_SIZE,
  ThreadWindowRegistry,
  threadWindowURL,
} from "./threadWindow"
import {
  buildDesktopContextMenuTemplate,
  buildDesktopMenuTemplate,
  type DesktopCommand,
} from "./menu"
import {
  classifyNavigationURL,
  classifyWindowOpenURL,
  createSecureWebPreferences,
  DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS,
  DESKTOP_CONNECTOR_SESSION_ORIGINS,
  type DesktopMediaKind,
  getDesktopContentSecurityPolicy,
  isAllowedDesktopMediaDownloadURL,
  isAllowedExternalURL,
  isAllowedRedirectURL,
  isDesktopClipboardReadConsentRequest,
  isXSignInPopupURL,
  resolveDesktopAppURL,
  shouldGrantDesktopPermissionCheck,
  shouldGrantDesktopPermissionRequest,
  withDesktopContentSecurityPolicy,
} from "./security"
import {
  DEFAULT_WINDOW_STATE,
  type PersistedWindowState,
  readPersistedWindowState,
  shouldPersistWindowState,
} from "./windowState"

const desktopMainDir = dirname(fileURLToPath(import.meta.url))

declare const __DITTO_DESKTOP_URL__: string | undefined
declare const __DITTO_DESKTOP_RELEASE_CHANNEL__: string | undefined
declare const __DITTO_DESKTOP_SIGNED_RELEASE__: boolean | undefined

installUserDataDirOverride()
app.setAppUserModelId("ai.omniaura.ditto.desktop")

let hasSingleInstanceLock = true
if (!areSmokeHooksEnabled()) {
  hasSingleInstanceLock = app.requestSingleInstanceLock()
  if (!hasSingleInstanceLock) {
    app.exit(0)
  } else {
    app.on("second-instance", (_event, commandLine) => {
      const oauthCallbackUrl =
        extractDesktopOAuthCallbackUrlFromArgv(commandLine)
      if (oauthCallbackUrl) {
        pendingDesktopOAuth?.handle.handleCallbackUrl?.(oauthCallbackUrl)
      }
      const launchUrl = extractDittoBrowserLaunchUrlFromArgv(commandLine)
      if (launchUrl) {
        forwardBrowserLaunchUrl(launchUrl)
        return
      }
      const existing = BrowserWindow.getAllWindows().find(
        (win) =>
          !win.isDestroyed() && desktopAppWebContents.has(win.webContents)
      )
      if (existing) {
        if (existing.isMinimized()) existing.restore()
        existing.show()
        existing.focus()
      }
    })
  }
}

// Register the local privileged scheme for the bundled Ditto UI before the
// Electron app becomes ready so WebCrypto, IndexedDB, localStorage, fetch,
// AudioWorklet, and ONNX WASM run in a secure, non-opaque local origin.
protocol.registerSchemesAsPrivileged([BUNDLED_APP_SCHEME_PRIVILEGE])

const desktopReleaseChannel =
  process.env.DITTO_DESKTOP_RELEASE_CHANNEL ??
  process.env.DITTO_DESKTOP_CHANNEL ??
  __DITTO_DESKTOP_RELEASE_CHANNEL__

const desktopAppURL = resolveDesktopAppURL({
  allowLoopbackOverride: areSmokeHooksEnabled(),
  buildOverride: __DITTO_DESKTOP_URL__,
  isPackaged: app.isPackaged,
  releaseChannel: desktopReleaseChannel,
  runtimeOverride: process.env.DITTO_DESKTOP_URL,
})
const desktopAppOrigin = getDesktopURLOrigin(desktopAppURL)
const authNavigationWebContents = new WeakSet<WebContents>()
const connectionPopupWebContents = new WeakSet<WebContents>()
const googleMessagesSignInWebContents = new WeakSet<WebContents>()
const xSignInWebContents = new WeakSet<WebContents>()
const discordCaptchaWebContents = new WeakSet<WebContents>()
const desktopAppWebContents = new WeakSet<WebContents>()
const guardedWebContents = new WeakSet<WebContents>()
const nativeRequire = createRequire(import.meta.url)
let localRuntime:
  | {
      status(): unknown
      currentWorkspace(): string | null
      selectWorkspace(folder: string): unknown
      run(
        provider: string,
        prompt: string,
        sessionId?: string
      ): { id: number; sessionId: string }
      cancel(id: number): boolean
      close(): Promise<void>
    }
  | undefined
let desktopSessionPersistence: DesktopSessionPersistence | undefined
let desktopSessionPersistenceDir = ""
function getDesktopSessionPersistence(): DesktopSessionPersistence {
  const userDataDir = app.getPath("userData")
  if (
    !desktopSessionPersistence ||
    desktopSessionPersistenceDir !== userDataDir
  ) {
    desktopSessionPersistence = new DesktopSessionPersistence(userDataDir)
    desktopSessionPersistenceDir = userDataDir
  }
  return desktopSessionPersistence
}

function getLocalChannelsDir(): string {
  return join(app.getPath("userData"), "local-channels")
}

let machineConnectorGrants: MachineConnectorGrants | undefined
let machineConnectorGrantsDir = ""
function getMachineConnectorGrants(): MachineConnectorGrants {
  const userDataDir = app.getPath("userData")
  if (!machineConnectorGrants || machineConnectorGrantsDir !== userDataDir) {
    machineConnectorGrants = new MachineConnectorGrants(
      userDataDir,
      undefined,
      logDesktopError
    )
    machineConnectorGrantsDir = userDataDir
  }
  return machineConnectorGrants
}

/**
 * desktop_machine_chat_connectors: chat connector sessions belong to this
 * computer and Ditto accounts use them by grant, so an account switch or
 * sign-out never signs a connector out.
 */
function machineChatConnectorsEnabled(): boolean {
  try {
    return getMachineConnectorGrants().isEnabled()
  } catch {
    return false
  }
}

/** The Ditto account the renderer last declared active; null when none. */
let activeDesktopUid: string | null = null
const messagesWindow = new GoogleMessagesWindow()
let messagesOwner: string | null = null
const messagesWeb = new GoogleMessagesWeb(
  () => (messagesOwner === activeDesktopUid ? messagesOwner : null),
  getLocalChannelsDir,
  (contents) => googleMessagesSignInWebContents.add(contents),
  () =>
    (sharedComputerService as { enabled?: boolean } | undefined)?.enabled ===
      true && !getSharedComputerLocalPolicy().status().localStopped
)

function endMessagesSession() {
  messagesOwner = null
  messagesWeb.detach()
  void messagesWindow.clear().catch(() => {
    logDesktopError(
      "Failed to clear private Messages session",
      new Error("cleanup failed")
    )
  })
}

function migrateDesktopSessionsForAccount(uid: string): void {
  try {
    // Machine-owned sessions are not stamped with (or checked against) the
    // account that happens to be active.
    const ownerAccountHash = machineChatConnectorsEnabled()
      ? null
      : hashDesktopAccountUid(uid)
    const vault = new GoogleMessagesVault(getLocalChannelsDir(), safeStorage)
    vault.migrate({
      ownerAccountHash,
      appVersion: app.getVersion(),
    })
  } catch (error) {
    logDesktopError(
      "Failed to migrate local desktop chat sessions (existing credentials preserved)",
      error
    )
  }
}

let channelRuntime:
  | {
      call(
        method: string,
        service: unknown,
        ...args: unknown[]
      ): Promise<unknown>
      syncCall(
        method: string,
        uid: unknown,
        ...args: unknown[]
      ): Promise<unknown>
      relayCall(method: string, ...args: unknown[]): Promise<unknown>
      stopRelayForSuspend(): void
      stopGoogleMessagesSidecar?: () => Promise<void>
      callAs(
        uid: string | null,
        method: string,
        service: unknown,
        ...args: unknown[]
      ): Promise<unknown>
      onAccessChanged?: () => void
      getActiveWorkReasons?: () => string[]
      hasActiveWork?: () => boolean
      close(): Promise<void>
    }
  | undefined

function getChannelRuntime() {
  if (!channelRuntime) {
    const { ChannelRuntime } = nativeRequire(
      app.isPackaged
        ? join(app.getAppPath(), "desktop/runtime/channel-host.cjs")
        : resolve(desktopMainDir, "../../desktop/runtime/channel-host.cjs")
    )
    let binaryDir = app.isPackaged
      ? join(process.resourcesPath, "channel-sidecars")
      : resolve(desktopMainDir, "../../desktop/runtime/native/bin")
    const fixtureDir = process.env.DITTO_DESKTOP_CHANNEL_FIXTURE_DIR
    if (areSmokeHooksEnabled() && fixtureDir) {
      const fixture = realpathSync(fixtureDir)
      const userDataPrefix = `${realpathSync(app.getPath("userData"))}${sep}`
      const insideProfile =
        process.platform === "win32"
          ? fixture.toLowerCase().startsWith(userDataPrefix.toLowerCase())
          : fixture.startsWith(userDataPrefix)
      if (!insideProfile)
        throw new Error(
          "Channel fixture must stay inside the disposable smoke profile."
        )
      binaryDir = fixture
    }
    const localChannelsHome = getLocalChannelsDir()
    const { assertNativeChatIsolation } = nativeRequire(
      app.isPackaged
        ? join(
            app.getAppPath(),
            "desktop/runtime/src/native-chat-isolation.cjs"
          )
        : resolve(
            desktopMainDir,
            "../../desktop/runtime/src/native-chat-isolation.cjs"
          )
    ) as {
      assertNativeChatIsolation: (opts: Record<string, unknown>) => unknown
    }
    assertNativeChatIsolation({
      channel: "local_channels",
      browserProfileDir: localBrowserHandle.getRuntime().getProfileDir(),
      userDataDir: app.getPath("userData"),
      channelDataDir: localChannelsHome,
    })
    const googleMessagesSidecar = new GoogleMessagesSidecarManager({
      userDataDir: app.getPath("userData"),
      isPackaged: app.isPackaged,
      smokeHooksEnabled: areSmokeHooksEnabled(),
      overrideBinaryPath: process.env.DITTO_GOOGLE_MESSAGES_BRIDGE_PATH,
      logError: logDesktopError,
    })
    const googleMessagesVault = new GoogleMessagesVault(
      localChannelsHome,
      safeStorage
    )
    channelRuntime = new ChannelRuntime({
      home: localChannelsHome,
      binaryDir,
      allowLocal: !app.isPackaged,
      isSessionPersistenceEnabled: () =>
        getDesktopSessionPersistence().isEnabled(),
      discordDeps: {
        solveCaptcha: async (
          challenge: DiscordCaptchaChallenge,
          captchaOptions?: { timeoutMs?: number }
        ) => {
          const focused = BrowserWindow.getFocusedWindow()
          const parent =
            focused &&
            !focused.isDestroyed() &&
            desktopAppWebContents.has(focused.webContents)
              ? focused
              : (BrowserWindow.getAllWindows().find(
                  (candidate) =>
                    !candidate.isDestroyed() &&
                    desktopAppWebContents.has(candidate.webContents)
                ) ?? null)
          const result = await solveDiscordCaptcha(challenge, {
            parent,
            logError: logDesktopError,
            ...(typeof captchaOptions?.timeoutMs === "number" &&
            Number.isFinite(captchaOptions.timeoutMs) &&
            captchaOptions.timeoutMs > 0
              ? { timeoutMs: captchaOptions.timeoutMs }
              : {}),
            registerWebContents: (contents) => {
              discordCaptchaWebContents.add(contents)
            },
          })
          if (result.ok && parent && !parent.isDestroyed()) {
            if (parent.isMinimized()) parent.restore()
            parent.show()
            parent.focus()
            app.focus({ steal: true })
          }
          return result
        },
        cancelCaptcha: () => cancelDiscordCaptcha("closed"),
      },
      googleMessagesDeps: {
        webConnector: messagesWeb,
        sidecar: googleMessagesSidecar,
        vault: googleMessagesVault,
        isSessionPersistenceEnabled: () =>
          getDesktopSessionPersistence().isEnabled(),
        getOwnerAccountHash: () =>
          machineChatConnectorsEnabled()
            ? null
            : getDesktopSessionPersistence().lastActiveAccountHash(),
        getAppVersion: () => app.getVersion(),
        signIn: async () => {
          const focused = BrowserWindow.getFocusedWindow()
          const parent =
            focused &&
            !focused.isDestroyed() &&
            desktopAppWebContents.has(focused.webContents)
              ? focused
              : (BrowserWindow.getAllWindows().find(
                  (candidate) =>
                    !candidate.isDestroyed() &&
                    desktopAppWebContents.has(candidate.webContents)
                ) ?? null)
          const result = await signInToGoogleMessages({
            parent,
            logError: logDesktopError,
            registerWebContents: (contents) => {
              googleMessagesSignInWebContents.add(contents)
            },
          })
          if (result.ok && parent && !parent.isDestroyed()) {
            if (parent.isMinimized()) parent.restore()
            parent.show()
            parent.focus()
            app.focus({ steal: true })
          }
          return result
        },
        cancelSignIn: () => cancelGoogleMessagesSignIn("closed"),
      },
      linkedinDeps: {
        driver: new LinkedInCdpDriver({
          getRuntime: () => localBrowserHandle.getRuntime(),
        }),
      },
      emit: (event: unknown) => {
        // Login events are broadcast, but only one window should report
        // each native outcome, even when a second window starts a login.
        const channel = event as { service?: string; event?: string }
        let report =
          channel?.service === "discord" &&
          (channel.event === "login.completed" ||
            channel.event === "login.failed")
        for (const window of BrowserWindow.getAllWindows()) {
          if (!desktopAppWebContents.has(window.webContents)) continue
          window.webContents.send(
            "desktop:channel-event",
            report ? { ...channel, reportHealth: true } : event
          )
          report = false
          if (channel?.event === "connection.restore_result") break
        }
      },
      connectorAccess: {
        enabled: () => machineChatConnectorsEnabled(),
        isGranted: (service: unknown, uid: unknown) =>
          getMachineConnectorGrants().isGranted(service, uid),
        isClaimed: (service: unknown) =>
          service === "discord" ||
          service === "googlemessages" ||
          service === "telegram" ||
          service === "linkedin"
            ? getMachineConnectorGrants().isClaimed(service)
            : true,
        claim: (service: unknown, uid: unknown) =>
          getMachineConnectorGrants().claim(service, uid),
        grant: (service: unknown, uid: unknown) =>
          getMachineConnectorGrants().grant(service, uid),
        activeUid: () => activeDesktopUid,
      },
    })
  }
  return channelRuntime!
}

function notifyConnectorAccessChanged(): void {
  try {
    channelRuntime?.onAccessChanged?.()
  } catch (error) {
    logDesktopError("Failed to apply connector access change", error)
  }
}

ipcMain.handle(
  "desktop:connector-grants",
  async (event, method: unknown, ...args: unknown[]) => {
    if (quitting || !trustedSender(event))
      return { ok: false, code: "unauthorized" }
    try {
      const value = handleMachineConnectorGrantsCall(
        getMachineConnectorGrants(),
        method,
        args,
        // A revoked account's relay keeps its socket but stops answering for
        // that connector at once; presence is rebuilt from grants.
        () => notifyConnectorAccessChanged()
      )
      return { ok: true, value }
    } catch (error) {
      logDesktopError("Connector sharing operation failed", error)
      return {
        ok: false,
        code: "refused",
        message:
          error instanceof Error ? error.message.slice(0, 200) : undefined,
      }
    }
  }
)

for (const [channel, mode] of [
  ["desktop:channels", "channel"],
  ["desktop:chat-sync", "sync"],
  ["desktop:channel-relay", "relay"],
] as const) {
  ipcMain.handle(
    channel,
    async (event, method: unknown, scope: unknown, ...args: unknown[]) => {
      if (quitting || !trustedSender(event) || typeof method !== "string")
        return { ok: false, code: "unauthorized" }
      try {
        if (
          mode === "channel" &&
          method === "messages-settings" &&
          (scope === "imessage" || scope === "slack")
        ) {
          if (process.platform !== "darwin") {
            return {
              ok: false,
              message:
                "System privacy settings shortcut is only available on macOS.",
            }
          }
          await shell.openExternal(
            "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
          )
          return { ok: true }
        }
        const runtime = getChannelRuntime()
        const value =
          mode === "relay"
            ? await runtime.relayCall(
                method,
                ...(scope === undefined ? [] : [scope, ...args])
              )
            : mode === "sync"
              ? await runtime.syncCall(method, scope, ...args)
              : await runtime.callAs(activeDesktopUid, method, scope, ...args)
        return {
          ok: true,
          value,
        }
      } catch (error) {
        logDesktopError("Local chat operation failed", error)
        if (mode === "relay" && error instanceof Error && error.message) {
          return {
            ok: false,
            code: "local-operation-failed",
            message: error.message.slice(0, 300),
          }
        }
        return { ok: false, ...classifyChannelError(error) }
      }
    }
  )
}

function trustedSender(event: Electron.IpcMainInvokeEvent): boolean {
  if (
    !desktopAppWebContents.has(event.sender) ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    return false
  }
  try {
    return (
      getDesktopURLOrigin(new URL(event.senderFrame.url)) === desktopAppOrigin
    )
  } catch {
    return false
  }
}

function getLocalRuntime() {
  if (!localRuntime) {
    const { LocalRuntime } = nativeRequire(
      app.isPackaged
        ? join(app.getAppPath(), "desktop/runtime/host.cjs")
        : resolve(desktopMainDir, "../../desktop/runtime/host.cjs")
    )
    localRuntime = new LocalRuntime({
      home: join(app.getPath("userData"), "local-runtime"),
      approve: async (
        provider: string,
        event: { payload?: { detail?: string; args?: unknown } },
        signal: AbortSignal
      ) => {
        const window = BrowserWindow.getFocusedWindow()
        if (!window || !desktopAppWebContents.has(window.webContents))
          return "decline"
        const result = await dialog.showMessageBox(window, {
          type: "question",
          title: `${provider} needs permission`,
          message: event.payload?.detail || "Allow this coding agent action?",
          detail: JSON.stringify(event.payload?.args ?? {}, null, 2).slice(
            0,
            12000
          ),
          buttons: ["Deny", "Allow once"],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          signal,
        })
        return result.response === 1 ? "accept" : "decline"
      },
      emit: (event: unknown) => {
        for (const window of BrowserWindow.getAllWindows()) {
          if (desktopAppWebContents.has(window.webContents))
            window.webContents.send("desktop:local-event", event)
        }
      },
    })
  }
  return localRuntime!
}

ipcMain.handle(
  "desktop:local",
  async (event, method: unknown, ...args: unknown[]) => {
    if (quitting || !trustedSender(event))
      return { ok: false, code: "unauthorized" }
    try {
      const runtime = getLocalRuntime()
      switch (method) {
        case "network-status":
          return { ok: true, value: await readDeviceNetworkStatus() }
        case "status":
          return { ok: true, value: runtime.status() }
        case "choose-workspace": {
          // The disposable smoke profile cannot drive a native folder dialog.
          const smokeFolder = process.env.DITTO_DESKTOP_SMOKE_WORKSPACE
          if (areSmokeHooksEnabled() && smokeFolder) {
            const value = runtime.selectWorkspace(smokeFolder)
            sessionStart.settingsChanged()
            return { ok: true, value }
          }
          const selection = await dialog.showOpenDialog({
            properties: ["openDirectory"],
          })
          if (selection.canceled || !selection.filePaths[0])
            return { ok: true, value: runtime.status() }
          const value = runtime.selectWorkspace(selection.filePaths[0])
          // Ditto-started sessions use the chosen project; re-advertise it.
          sessionStart.settingsChanged()
          return { ok: true, value }
        }
        case "run":
          if (typeof args[0] !== "string" || typeof args[1] !== "string") break
          if (args[2] !== undefined && typeof args[2] !== "string") break
          return { ok: true, value: runtime.run(args[0], args[1], args[2]) }
        case "cancel":
          if (typeof args[0] !== "number") break
          return { ok: true, value: runtime.cancel(args[0]) }
      }
    } catch (error) {
      logDesktopError("Local operation failed", error)
      return { ok: false, code: "local-operation-failed" }
    }
    return { ok: false, code: "invalid-operation" }
  }
)

// "Let Ditto start coding sessions on this computer": the per-account opt-in,
// the host connection's session starts through the bundled Ditto CLI, and the
// Settings list (sessionStart.ts, docs/desktop-session-start.md).
const sessionStart = registerSessionStart({
  trustedSender,
  isQuitting: () => quitting,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
  userDataDir: () => app.getPath("userData"),
  activeUid: () => activeDesktopUid,
  projects: () => {
    const workspace = getLocalRuntime().currentWorkspace()
    return workspace ? [workspace] : []
  },
  loadHost: () =>
    (
      nativeRequire(
        app.isPackaged
          ? join(app.getAppPath(), "desktop/runtime/src/session-start.cjs")
          : resolve(
              desktopMainDir,
              "../../desktop/runtime/src/session-start.cjs"
            )
      ) as { SessionStartHost: SessionStartHostConstructor }
    ).SessionStartHost,
})
app.on("browser-window-focus", () => sessionStart.noteFocus())

const legacyImport = installLegacyImport({
  load: () =>
    nativeRequire(
      app.isPackaged
        ? join(app.getAppPath(), "desktop/runtime/legacy-import.cjs")
        : resolve(desktopMainDir, "../../desktop/runtime/legacy-import.cjs")
    ),
  smokeHooksEnabled: areSmokeHooksEnabled(),
  trustedSender,
  isQuitting: () => quitting,
  logError: logDesktopError,
})

// The no-sign-in gamma path (DITTO-2803, Gamma Integration Standard V1.3
// §4a): a payment hotkey on this computer, separate from the instant-start
// key, signs btauth/1 requests to allowlisted Ditto Router routes only.
const gammaTransport = registerGammaWallet({
  trustedSender,
  isQuitting: () => quitting,
  logError: logDesktopError,
  apiBase: resolveDesktopApiBase(
    process.env.DITTO_DESKTOP_API_BASE,
    areSmokeHooksEnabled()
  ),
  allowLoopback: areSmokeHooksEnabled(),
})

let featurePauses: ReturnType<typeof installFeaturePauses>
registerDesktopCapabilities({
  pausedFeatures: () => featurePauses?.paused() ?? [],
  gamma: gammaTransport,
  getVideoService: getSharedVideoService,
  getVideoAgent: getSharedVideoAgent,
  getMacRunnerStatus: () => macRunnerSidecarHandle.status(),
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
  getChannelRuntime,
  approveChannelAction: async (details, signal) => {
    const focused = BrowserWindow.getFocusedWindow()
    const window =
      focused &&
      !focused.isDestroyed() &&
      desktopAppWebContents.has(focused.webContents)
        ? focused
        : BrowserWindow.getAllWindows().find(
            (candidate) =>
              !candidate.isDestroyed() &&
              desktopAppWebContents.has(candidate.webContents)
          )
    if (!window) return "decline"
    const accountSummary = details.accountLabel
      ? `${details.accountLabel} (${details.accountId})`
      : details.accountId
    const lines = [
      `Account: ${accountSummary}`,
      `Channel: ${details.channelId}`,
      ...(details.replyToId ? [`Replying to: ${details.replyToId}`] : []),
      "",
      details.content,
    ]
    const serviceLabel =
      details.service === "discord"
        ? "Discord"
        : details.service === "telegram"
          ? "Telegram"
          : details.service === "googlemessages"
            ? "Google Messages"
            : details.service
    const result = await dialog.showMessageBox(window, {
      type: "question",
      title: `Approve ${serviceLabel} message`,
      message:
        details.action === `${details.service}.reply`
          ? `Allow Ditto to reply to this ${serviceLabel} message?`
          : `Allow Ditto to send this ${serviceLabel} message?`,
      detail: lines.join("\n").slice(0, 12000),
      buttons: ["Deny", "Send message"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal,
    })
    return result.response === 1 ? "accept" : "decline"
  },
})

// Shared lazily-created Mac-local policy and ComputerService so Live Mode,
// permission onboarding, and the Layer-5 STOP kill switch share one policy.
let sharedComputerLocalPolicy: ComputerLocalPolicyLike | undefined
function getSharedComputerLocalPolicy(): ComputerLocalPolicyLike {
  if (!sharedComputerLocalPolicy) {
    const { ComputerLocalPolicy } = nativeRequire(
      app.isPackaged
        ? join(
            app.getAppPath(),
            "desktop/runtime/src/computer-local-policy.cjs"
          )
        : resolve(
            desktopMainDir,
            "../../desktop/runtime/src/computer-local-policy.cjs"
          )
    ) as {
      ComputerLocalPolicy: new (opts: {
        userDataDir: string
        logsDir?: string
      }) => ComputerLocalPolicyLike
    }
    sharedComputerLocalPolicy = new ComputerLocalPolicy({
      userDataDir: app.getPath("userData"),
      logsDir: app.getPath("logs"),
    })
  }
  return sharedComputerLocalPolicy
}

let sharedComputerService: ComputerServiceLike | undefined
function getSharedComputerService(): ComputerServiceLike {
  if (!sharedComputerService) {
    const { ComputerService } = nativeRequire(
      app.isPackaged
        ? join(app.getAppPath(), "desktop/runtime/src/computer-service.cjs")
        : resolve(
            desktopMainDir,
            "../../desktop/runtime/src/computer-service.cjs"
          )
    ) as {
      ComputerService: new (opts: {
        dataDir: string
        localPolicy?: ComputerLocalPolicyLike
      }) => ComputerServiceLike
    }
    sharedComputerService = new ComputerService({
      dataDir: app.getPath("userData"),
      localPolicy: getSharedComputerLocalPolicy(),
    })
  }
  return sharedComputerService
}

/** The small Mac program behind the launcher's paste and the permission card. */
function computerHelperPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, "channel-sidecars/ditto-computer-use")
    : resolve(
        desktopMainDir,
        "../../desktop/runtime/native/bin/ditto-computer-use"
      )
}

// Video Studio shares the Mac-local policy (a local STOP refuses video tools
// too) and rides the computer relay.
let sharedVideoService: VideoServiceLike | undefined
function getSharedVideoService(): VideoServiceLike {
  if (!sharedVideoService) {
    const { VideoService } = nativeRequire(
      app.isPackaged
        ? join(app.getAppPath(), "desktop/runtime/src/video-service.cjs")
        : resolve(desktopMainDir, "../../desktop/runtime/src/video-service.cjs")
    ) as {
      VideoService: new (opts: {
        userDataDir: string
        localPolicy?: ComputerLocalPolicyLike
        onChange?: () => void
      }) => VideoServiceLike
    }
    sharedVideoService = new VideoService({
      userDataDir: app.getPath("userData"),
      localPolicy: getSharedComputerLocalPolicy(),
      onChange: () => {
        // Turning Video Studio off drops a relay that only it kept up;
        // turning it on links a relay that is down (Video Studio alone is
        // enough to keep it up).
        const computer = sharedComputerService as
          | { enabled?: boolean }
          | undefined
        const browser = localBrowserHandle.getDriver() as
          | { enabled?: boolean }
          | null
          | undefined
        if (
          !sharedVideoService?.enabled &&
          !computer?.enabled &&
          !browser?.enabled
        ) {
          computerRelayHandle?.stop("Video Studio is off on this Mac.")
        } else if (sharedVideoService?.enabled) {
          void computerRelayHandle?.relink().catch((error: unknown) => {
            logDesktopError(
              "Computer relay did not link for Video Studio",
              error
            )
          })
        }
      },
    })
  }
  return sharedVideoService
}

// The local video agent drives the same VideoService (so a local STOP and
// path confinement apply) with a model on this Mac, Ditto Router as fallback.
let sharedVideoAgent: VideoAgentLike | undefined
function getSharedVideoAgent(): VideoAgentLike {
  if (!sharedVideoAgent) {
    const { VideoAgentRunner, VideoAgentSettings } = nativeRequire(
      app.isPackaged
        ? join(app.getAppPath(), "desktop/runtime/src/video-agent.cjs")
        : resolve(desktopMainDir, "../../desktop/runtime/src/video-agent.cjs")
    ) as {
      VideoAgentRunner: new (opts: {
        videoService: VideoServiceLike
        settings: unknown
      }) => VideoAgentLike
      VideoAgentSettings: new (opts: { userDataDir: string }) => unknown
    }
    sharedVideoAgent = new VideoAgentRunner({
      videoService: getSharedVideoService(),
      settings: new VideoAgentSettings({
        userDataDir: app.getPath("userData"),
      }),
    })
  }
  return sharedVideoAgent
}

let updateIdentityComputerUseCapabilities:
  | ((snapshot: ComputerUseCapabilitiesSnapshot | null) => void)
  | undefined
let latestComputerUsePermissions: {
  accessibility: boolean
  screenRecording: boolean
  checkedAt: string
} | null = null
let latestAutonomousSocialOrigins: string[] = []

const publishComputerUseCapabilities = () => {
  updateIdentityComputerUseCapabilities?.(
    composeComputerUseCapabilities({
      permissions: latestComputerUsePermissions,
      browserControlEnabled:
        getSharedComputerLocalPolicy().status().browserControlEnabled === true,
      autonomousSocialOrigins: latestAutonomousSocialOrigins,
    })
  )
}

const onComputerUsePermissionsChange = (
  snapshot: ComputerUseCapabilitiesSnapshot | null
) => {
  latestComputerUsePermissions = snapshot
    ? {
        accessibility: snapshot.accessibility,
        screenRecording: snapshot.screenRecording,
        checkedAt: snapshot.checkedAt,
      }
    : null
  publishComputerUseCapabilities()
}

registerComputerLive({
  desktopMainDir,
  nativeRequire,
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
  getComputerService: getSharedComputerService,
  onPermissionsChange: onComputerUsePermissionsChange,
})

registerComputerPermissions({
  showPanel: (sender, pane, helperPath) => {
    const owner = BrowserWindow.fromWebContents(sender)
    if (!owner) return undefined
    return showComputerPermissionPanel({
      owner,
      pane,
      helperPath,
      settingsFinder: computerHelperPath(),
      assets: join(desktopMainDir, "permissions"),
      onClose: () => {
        if (!owner.isDestroyed()) owner.show()
      },
      logError: logDesktopError,
    })
  },
  getComputerService: getSharedComputerService,
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
  onPermissionsChange: onComputerUsePermissionsChange,
})

let computerRelayHandle: ComputerRelayHandle | undefined
const localActivityRegistry = new LocalActivityRegistry()
let activeBrowserLease: ActivityLeaseHandle | null = null
let computerKillSwitchHandle:
  | {
      triggerLocalStop: (reason?: string) => Promise<unknown>
      setLiveViewIndicator: (indicator: {
        active: boolean
        controlState: "agent" | "human" | "paused"
        viewerLabel?: string
      }) => void
    }
  | undefined

let widevineReadyPromise: Promise<void> | null = null
const ensureWidevineReady = (): Promise<void> => {
  if (!widevineReadyPromise) {
    if (typeof components?.whenReady === "function") {
      const pending = Promise.resolve()
        .then(() => components.whenReady())
        .then(() => undefined)
        .catch((error) => {
          if (widevineReadyPromise === pending) {
            widevineReadyPromise = null
          }
          logDesktopError("Widevine CDM component readiness failed", error)
        })
      widevineReadyPromise = pending
    } else {
      widevineReadyPromise = Promise.resolve()
    }
  }
  return widevineReadyPromise
}

const localBrowserHandle: LocalBrowserHandle = registerLocalBrowser({
  desktopMainDir,
  nativeRequire,
  getLocalPolicy: getSharedComputerLocalPolicy,
  waitForWidevineReady: ensureWidevineReady,
  onControlAction: (action, params) =>
    computerRelayHandle
      ? computerRelayHandle.callControlAction(action, params)
      : Promise.resolve({
          ok: true,
          localOnly: true,
          code: "relay_disconnected",
          state: action === "take-over" ? "human" : "agent",
        }),
  onLocalStop: (reason) =>
    computerKillSwitchHandle
      ? computerKillSwitchHandle.triggerLocalStop(reason)
      : Promise.resolve(),
  onActivity: (activity) => {
    if (typeof activity.driving !== "boolean") return
    if (activity.driving) {
      if (!activeBrowserLease) {
        activeBrowserLease = localActivityRegistry.acquireLease(
          "browser",
          "local-browser-turn",
          activity.taskLabel
            ? `Browser task: ${activity.taskLabel}`
            : "Built-in browser task in progress"
        )
      }
    } else if (activeBrowserLease) {
      activeBrowserLease.release()
      activeBrowserLease = null
    }
  },
  onBrowserControlChange: publishComputerUseCapabilities,
  onAutonomousSocialOriginsChange: (origins) => {
    latestAutonomousSocialOrigins = [...origins]
    publishComputerUseCapabilities()
  },
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
})
latestAutonomousSocialOrigins = localBrowserHandle.getAutonomousSocialOrigins()

const computerKillSwitch = registerComputerKillSwitch({
  getLocalPolicy: getSharedComputerLocalPolicy,
  onPolicyChange: (policy) => {
    if (app.isReady() && policy.localStopped !== menuStopped) {
      createAppMenu(desktopUpdater?.check)
    }
    localBrowserHandle.syncCompanionPolicyState()
  },
  stopComputerRuntime: async (reason) => {
    computerRelayHandle?.stop(
      reason
        ? `Local computer control stopped (${reason}).`
        : "Local computer control is stopped on this Mac."
    )
    sharedVideoService?.cancelAll("local_stop")
    sharedVideoAgent?.cancelAll("local_stop")
    await Promise.race([
      localBrowserHandle.stopAutomation(reason || "local_stop").catch(() => {}),
      new Promise<void>((resolveTimer) => {
        const t = setTimeout(resolveTimer, 2_000)
        t.unref?.()
      }),
    ])
    if (activeBrowserLease) {
      activeBrowserLease.release()
      activeBrowserLease = null
    }
    if (sharedComputerService) {
      await sharedComputerService.stop()
    }
  },
  openSafetySettings: () => sendDesktopCommand("settings"),
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
})
computerKillSwitchHandle = computerKillSwitch

registerEdgeNode({
  desktopMainDir,
  nativeRequire,
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
})

const macRunnerSidecarHandle = registerMacRunnerSidecar({
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
})

let desktopIdentityHandle:
  | {
      updateComputerUseCapabilities: (
        snapshot: ComputerUseCapabilitiesSnapshot | null
      ) => void
      getDeviceRelayIdentity(uid: string): {
        hasKey: boolean
        deviceId: string
        hostId: string | null
        keyAlg: "ed25519" | "p256" | null
        publicKey: string | null
      }
      signEgressChallenge(
        uid: string,
        challenge: string
      ): Promise<string | null>
      signComputerRelayChallenge(
        uid: string,
        challenge: string
      ): Promise<string | null>
      handleEgressRevoked(uid: string): void
    }
  | undefined

computerRelayHandle = registerComputerRelay({
  desktopMainDir,
  nativeRequire,
  getComputerService: getSharedComputerService,
  getBrowserDriver: () => localBrowserHandle.getDriver(),
  getVideoService: getSharedVideoService,
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
  getDeviceIdentity: (uid) =>
    desktopIdentityHandle?.getDeviceRelayIdentity(uid) ?? null,
  signChallenge: (uid, challenge) =>
    desktopIdentityHandle?.signComputerRelayChallenge(uid, challenge) ?? null,
  onRevoked: (uid) => {
    localBrowserHandle.handleDeviceRevoked()
    desktopIdentityHandle?.handleEgressRevoked(uid)
  },
  onPermissionLapse: (lapse) => {
    onComputerUsePermissionsChange({
      accessibility: lapse.accessibility,
      screenRecording: lapse.screenRecording,
      checkedAt: lapse.checkedAt,
    })
  },
  onLiveViewIndicator: (indicator) => {
    computerKillSwitch.setLiveViewIndicator(indicator)
    localBrowserHandle.syncCompanionControlState(indicator.controlState)
  },
  onRelayStatus: (status) => {
    localBrowserHandle.syncCompanionRelayStatus(status)
  },
})

registerEgressTunnel({
  desktopMainDir,
  nativeRequire,
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
  signChallenge: (uid, challenge) =>
    desktopIdentityHandle?.signEgressChallenge(uid, challenge) ?? null,
  onRevoked: (uid) => {
    localBrowserHandle.handleDeviceRevoked()
    desktopIdentityHandle?.handleEgressRevoked(uid)
  },
})

registerSecurityKeyBridge({
  desktopMainDir,
  nativeRequire,
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  logError: logDesktopError,
})

// Desktop instant start (DITTO-3077). Registered before any window loads, so
// its fresh-install answer reads userData as this launch found it.
registerLocalWallet({
  trustedSender,
  isQuitting: () => quitting,
  logError: logDesktopError,
})

const plaidLocalHandle = registerPlaidLocal({
  trustedSender,
  isQuitting: () => quitting,
  openExternal: async (url) => {
    await shell.openExternal(url)
  },
  logError: logDesktopError,
})

async function clearPlaidLocalForSignOut(): Promise<void> {
  try {
    await plaidLocalHandle.clearForSignOut()
  } catch (error) {
    logDesktopError("Failed to clear Plaid local state on sign-out", error)
  }
}

const agentTraceBackupHandle = registerAgentTraceBackup({
  trustedSender,
  isQuitting: () => quitting,
  logError: logDesktopError,
})

async function clearAgentTraceBackupForSignOut(): Promise<void> {
  try {
    await agentTraceBackupHandle.clearForSignOut()
  } catch (error) {
    logDesktopError(
      "Failed to clear agent trace backup handle on sign-out",
      error
    )
  }
}

const xLocalAuthManager = registerXLocalAuth({
  trustedSender,
  isQuitting: () => quitting,
  logError: logDesktopError,
  registerSignInWebContents: (contents) => {
    xSignInWebContents.add(contents)
  },
  getParentWindow: dialogParentWindow,
})

registerXWriteService({
  browserReply: new XBrowserReplyDriver(() => {
    if (quitting) return
    const driver = localBrowserHandle.getDriver()
    return driver.enabled && !driver.isHumanControlActive?.()
      ? localBrowserHandle.getRuntime()
      : undefined
  }),
  authManager: xLocalAuthManager,
  trustedSender,
  isQuitting: () => quitting,
  logError: logDesktopError,
  getParentWindow: dialogParentWindow,
})

async function clearXLocalAuthForSignOut(): Promise<void> {
  try {
    await xLocalAuthManager.clearForSignOut()
  } catch (error) {
    logDesktopError("Failed to clear local X auth session", error)
  }
}

let instagramWriteServiceRef:
  | ReturnType<typeof registerInstagramWriteService>
  | undefined

const { manager: instagramLocalAuthManager, driver: instagramCdpDriver } =
  registerInstagramLocalAuth({
    getBrowserRuntime: () => localBrowserHandle.getRuntime(),
    trustedSender,
    isQuitting: () => quitting,
    logError: logDesktopError,
    getParentWindow: dialogParentWindow,
    onDisconnectOrStop: () => {
      instagramWriteServiceRef?.stopScheduler()
    },
  })

const instagramWriteService = registerInstagramWriteService({
  authManager: instagramLocalAuthManager,
  publisher: instagramCdpDriver,
  trustedSender,
  isAppContents: (contents) => desktopAppWebContents.has(contents),
  isQuitting: () => quitting,
  logError: logDesktopError,
  getParentWindow: dialogParentWindow,
})
instagramWriteServiceRef = instagramWriteService

localActivityRegistry.registerProbe("instagram-scheduled-writes", (now) => {
  const posts = instagramWriteService.listScheduledPosts()
  const imminent = posts.filter((post) => {
    if (post.status === "publishing") {
      return true
    }
    if (post.status !== "scheduled") return false
    const dueMs = Date.parse(post.scheduledFor)
    return (
      Number.isFinite(dueMs) && dueMs - now <= SCHEDULED_SOCIAL_WRITE_MARGIN_MS
    )
  })
  return imminent.map((post) => ({
    kind: "social_write" as const,
    id: `instagram:${post.id}`,
    label:
      post.status === "publishing"
        ? "Instagram post publish in progress"
        : "Scheduled Instagram post due within 10 minutes",
    since: now,
  }))
})

localActivityRegistry.registerProbe("local-channels-runtime", (now) => {
  if (!channelRuntime) return []
  if (typeof channelRuntime.getActiveWorkReasons === "function") {
    const labels = channelRuntime.getActiveWorkReasons()
    return labels.map((label, idx) => ({
      kind: "local_channels" as const,
      id: `channel-work-${idx}`,
      label: String(label),
      since: now,
    }))
  }
  if (typeof channelRuntime.hasActiveWork === "function") {
    return channelRuntime.hasActiveWork()
      ? [
          {
            kind: "local_channels" as const,
            id: "local-channels-active",
            label: "Native chat bridge activity in progress",
            since: now,
          },
        ]
      : []
  }
  // Fail closed if a loaded channel runtime does not expose activity status.
  return [
    {
      kind: "local_channels" as const,
      id: "local-channels-unknown",
      label: "Unable to verify native chat runtime idle state",
      since: now,
    },
  ]
})

async function clearInstagramLocalForSignOut(): Promise<void> {
  try {
    instagramWriteService.clearForSignOut()
  } catch (error) {
    logDesktopError("Failed to clear local Instagram schedule", error)
  }
  try {
    await instagramLocalAuthManager.clearForSignOut()
  } catch (error) {
    logDesktopError("Failed to clear local Instagram session", error)
  }
}
desktopIdentityHandle = registerDesktopIdentity({
  trustedSender,
  isQuitting: () => quitting,
  appWebContents: desktopAppWebContents,
  log: logDesktopError,
  openExternal: openExternalAllowlisted,
  selectedWorkspace: () => getLocalRuntime().currentWorkspace(),
  sessionStartHost: () => sessionStart.host(),
  stopAccountSessions: () => sessionStart.stopAll(),
  smokeHooks: areSmokeHooksEnabled(),
  desktopAppOrigin: desktopAppOrigin,
  authProviderOrigins: DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS,
  shouldSkipInitialAccountSwitch: (incomingUid) =>
    getDesktopSessionPersistence().shouldPreserveOnInitialActivation(
      incomingUid
    ),
  onAccountActivated: (uid) => {
    if (messagesOwner !== uid) endMessagesSession()
    messagesOwner = uid || null
    activeDesktopUid = uid || null
    launcher?.setAccount(uid || null)
    // The next account's own opt-in decides whether this computer advertises.
    sessionStart.settingsChanged()
    // The new active account's grants now decide what it may use.
    notifyConnectorAccessChanged()
    const persistence = getDesktopSessionPersistence()
    if (!uid || !persistence.isEnabled()) return
    try {
      persistence.recordActiveAccount(uid, app.getVersion())
    } catch (error) {
      logDesktopError("Failed to record active desktop account state", error)
    }
    migrateDesktopSessionsForAccount(uid)
  },
  onAccountSignedOut: () => {
    endMessagesSession()
    activeDesktopUid = null
    launcher?.setAccount(null)
    sessionStart.settingsChanged()
    notifyConnectorAccessChanged()
    try {
      getDesktopSessionPersistence().clearActiveAccount()
    } catch (error) {
      logDesktopError("Failed to clear active desktop account state", error)
    }
  },
  onAccountForgotten: async (uid) => {
    if (messagesOwner === uid) endMessagesSession()
    try {
      getSharedComputerLocalPolicy().setComputerUseOn(uid, false)
    } catch (error) {
      logDesktopError("Failed to forget Computer Use on sign-out", error)
    }
    void launcher?.forgetAccount(uid)
    void messagesWeb.forget(uid).catch(() => {
      logDesktopError(
        "Failed to remove Google Messages browser data",
        new Error("Profile cleanup failed")
      )
    })
    // Signing an account out of this computer removes its access, not the
    // computer's connector sessions. Stored grants are revoked even while
    // machine mode is off, so turning it back on cannot revive them.
    try {
      const grants = getMachineConnectorGrants()
      grants.revokeAccount(uid)
      if (grants.takeUnsavedRevoke())
        logDesktopError(
          "Revoked connector access on sign-out, but could not save it",
          new Error("machine connector grants write failed")
        )
    } catch (error) {
      logDesktopError("Failed to revoke connector access on sign-out", error)
    }
    if (!machineChatConnectorsEnabled()) return
    notifyConnectorAccessChanged()
    if (channelRuntime) {
      await channelRuntime.relayCall("unlink", uid).catch((error) => {
        logDesktopError("Failed to close local chat relay on sign-out", error)
      })
    }
  },
  setSessionPersistenceEnabled: (enabled, activeUid) => {
    const persistence = getDesktopSessionPersistence()
    const next = persistence.setEnabled(enabled, activeUid, app.getVersion())
    if (next.enabled && activeUid) {
      migrateDesktopSessionsForAccount(activeUid)
    }
    return { enabled: next.enabled }
  },
  onAccountSwitch: async () => {
    endMessagesSession()
    try {
      // Machine mode keeps chat connectors signed in; the next account's
      // grants decide what it may use (applied on activation).
      await teardownChatConnectorsForAccountChange(
        {
          machineMode: machineChatConnectorsEnabled(),
          isQuitting: () => quitting,
          runtime: channelRuntime,
          clearGoogleMessagesVault: () =>
            new GoogleMessagesVault(getLocalChannelsDir(), safeStorage).clear(),
          log: logDesktopError,
        },
        "switch"
      )
    } catch (error) {
      logDesktopError(
        "Failed to clear Google Messages state on account switch",
        error
      )
    } finally {
      await clearPlaidLocalForSignOut()
      await clearAgentTraceBackupForSignOut()
      await clearXLocalAuthForSignOut()
      await clearInstagramLocalForSignOut()
    }
  },
})
updateIdentityComputerUseCapabilities =
  desktopIdentityHandle.updateComputerUseCapabilities
if (latestComputerUsePermissions) {
  publishComputerUseCapabilities()
}

let drained = false
let quitting = false
app.on("before-quit", (event) => {
  pendingDesktopOAuth?.handle.cancel()
  cancelGoogleMessagesSignIn("closed")
  try {
    plaidLocalHandle.shutdown()
  } catch (error) {
    logDesktopError("Failed to shut down Plaid local service", error)
  }
  try {
    agentTraceBackupHandle.shutdown()
  } catch (error) {
    logDesktopError("Failed to shut down agent trace backup service", error)
  }
  xLocalAuthManager.shutdown()
  instagramWriteService.shutdown()
  instagramLocalAuthManager.shutdown()
  // Sessions Ditto started here stop with Desktop, like Remote Control.
  sessionStart.shutdown()
  if (
    (!localRuntime &&
      !channelRuntime &&
      !sharedComputerService &&
      !sharedVideoService) ||
    drained
  )
    return
  event.preventDefault()
  quitting = true
  const runtime = localRuntime
  const chats = channelRuntime
  const computer = sharedComputerService
  const video = sharedVideoService
  sharedVideoAgent?.cancelAll("quit")
  sharedVideoAgent = undefined
  localRuntime = undefined
  channelRuntime = undefined
  sharedComputerService = undefined
  sharedVideoService = undefined
  void Promise.allSettled([
    runtime?.close(),
    chats?.close(),
    computer?.stop(),
    video?.close(),
  ]).finally(() => {
    drained = true
    app.quit()
  })
})

app.enableSandbox()

function installUserDataDirOverride(): void {
  const userDataDir = process.env.DITTO_DESKTOP_USER_DATA_DIR
  if (!userDataDir) return

  const resolvedUserDataDir = resolve(userDataDir)
  mkdirSync(resolvedUserDataDir, { recursive: true })
  app.setPath("userData", resolvedUserDataDir)
}

function getPreloadPath(): string {
  return join(desktopMainDir, "../preload/preload.cjs")
}

function getAppIconPath(): string {
  if (process.platform === "win32") {
    const icoPath = join(app.getAppPath(), "public/icons/desktop/icon.ico")
    if (existsSync(icoPath)) return icoPath
  }
  return join(app.getAppPath(), "public/icons/desktop/icon.png")
}

function getWindowStatePath(): string {
  return join(app.getPath("userData"), "window-state.json")
}

function readWindowState(): PersistedWindowState {
  try {
    const raw = readFileSync(getWindowStatePath(), "utf8")
    return readPersistedWindowState(raw) ?? DEFAULT_WINDOW_STATE
  } catch {
    // Missing or invalid window state should never block startup.
  }

  return DEFAULT_WINDOW_STATE
}

function persistWindowState(window: BrowserWindow): void {
  if (
    !shouldPersistWindowState({
      isDestroyed: window.isDestroyed(),
      isFullScreen: window.isFullScreen(),
      isMinimized: window.isMinimized(),
    })
  ) {
    return
  }

  try {
    const bounds = window.getBounds()
    writeFileSync(getWindowStatePath(), `${JSON.stringify(bounds, null, 2)}\n`)
  } catch (error) {
    logDesktopError("Failed to persist window state", error)
  }
}

function areSmokeHooksEnabled(): boolean {
  return process.env.DITTO_DESKTOP_ENABLE_SMOKE_HOOKS === "true"
}

function installWindowStatePersistence(window: BrowserWindow): void {
  let saveTimer: ReturnType<typeof setTimeout> | undefined

  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => persistWindowState(window), 400)
  }

  window.on("resize", scheduleSave)
  window.on("move", scheduleSave)
  window.on("close", () => {
    if (saveTimer) clearTimeout(saveTimer)
    persistWindowState(window)
  })
}

function getLogPath(): string {
  const logsPath = app.getPath("logs")
  mkdirSync(logsPath, { recursive: true })
  return join(logsPath, "desktop.log")
}

const desktopLogger = new DesktopFileLogger({ getLogPath })

function logDesktopError(message: string, error?: unknown): void {
  desktopLogger.log(message, error)
}

function installCrashLogging(): void {
  process.on("uncaughtException", (error) => {
    logDesktopError("Uncaught exception", error)
  })

  process.on("unhandledRejection", (reason) => {
    logDesktopError("Unhandled rejection", reason)
  })
}

function getExternalOpenSmokeLogPath(): string | null {
  const logPath = process.env.DITTO_DESKTOP_EXTERNAL_OPEN_LOG_PATH
  return logPath ? resolve(logPath) : null
}

function recordExternalOpenForSmoke(url: string): boolean {
  const logPath = getExternalOpenSmokeLogPath()
  // Outside a smoke run a stray log path must not swallow real link opens.
  if (!logPath || !areSmokeHooksEnabled()) return false

  mkdirSync(dirname(logPath), { recursive: true })
  appendFileSync(
    logPath,
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      url: sanitizeDesktopLogValue(url),
    })}\n`
  )
  return true
}

async function openExternalAllowlisted(url: string): Promise<boolean> {
  if (!isAllowedExternalURL(url)) {
    logDesktopError("Blocked external URL", url)
    return false
  }

  if (recordExternalOpenForSmoke(url)) {
    return true
  }

  if (/^(?:discord|slack|tg|whatsapp):\/\//i.test(url)) {
    const parsed = new URL(url)
    const isDiscord = parsed.protocol === "discord:"
    const discordWeb = isDiscord
      ? `https://discord.com${parsed.pathname}`
      : undefined
    if (
      !(await Promise.resolve(app.getApplicationNameForProtocol(parsed.href)))
    ) {
      if (discordWeb) {
        await shell.openExternal(discordWeb)
        return true
      }
      return false
    }
    try {
      await shell.openExternal(parsed.href)
    } catch (error) {
      logDesktopError("Failed to open chat app deep link", error)
      if (discordWeb) {
        await shell.openExternal(discordWeb)
        return true
      }
      return false
    }
    return true
  }

  await shell.openExternal(url)
  return true
}

async function clearDesktopAuthProviderSessionData(): Promise<void> {
  await session.defaultSession.clearData({
    dataTypes: ["cookies", "localStorage", "indexedDB", "serviceWorkers"],
    originMatchingMode: "third-parties-included",
    origins: [
      ...DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS,
      ...DESKTOP_CONNECTOR_SESSION_ORIGINS,
    ],
  })
}

function secureChildWindowOptions() {
  return {
    webPreferences: createSecureWebPreferences({
      devTools: !app.isPackaged,
    }),
  }
}

function openerIsDesktopApp(contents: WebContents): boolean {
  if (!desktopAppWebContents.has(contents)) return false
  try {
    return getDesktopURLOrigin(new URL(contents.getURL())) === desktopAppOrigin
  } catch {
    return false
  }
}

function classifyWindowOpenFrom(
  contents: WebContents,
  url: string,
  disposition: string
) {
  return classifyWindowOpenURL(url, desktopAppOrigin, {
    openerIsDesktopApp: openerIsDesktopApp(contents),
    popupWindow: disposition === "new-window",
  })
}

function handleWindowOpen(
  contents: WebContents,
  url: string,
  disposition: string
) {
  const decision = classifyWindowOpenFrom(contents, url, disposition)

  if (
    decision === "allow-auth-popup" ||
    decision === "allow-connection-popup"
  ) {
    return {
      action: "allow" as const,
      overrideBrowserWindowOptions: secureChildWindowOptions(),
    }
  }

  if (decision === "open-external") {
    setImmediate(() => {
      openExternalAllowlisted(url).catch((error) => {
        logDesktopError("Failed to open external URL", error)
      })
    })
  } else {
    logDesktopError("Blocked new window URL", url)
  }

  return { action: "deny" as const }
}

/** The kind of media under the pointer, when its bytes loaded and may be saved. */
function savableMediaKind(
  params: Electron.ContextMenuParams
): DesktopMediaKind | undefined {
  const { mediaType, srcURL } = params
  let kind: DesktopMediaKind | undefined
  if (mediaType === "image" && params.hasImageContents) kind = mediaType
  if (
    (mediaType === "audio" || mediaType === "video") &&
    params.mediaFlags.canSave &&
    !params.mediaFlags.inError
  )
    kind = mediaType
  return kind &&
    isAllowedDesktopMediaDownloadURL(srcURL, desktopAppOrigin, kind)
    ? kind
    : undefined
}

function installNavigationGuards(contents: WebContents): void {
  if (guardedWebContents.has(contents)) return
  guardedWebContents.add(contents)

  contents.setWindowOpenHandler(({ url, disposition, frameName }) => {
    if (frameName === CHAT_FRAME) {
      const parent = BrowserWindow.fromWebContents(contents)
      if (
        url !== "about:blank" ||
        !parent ||
        !openerIsDesktopApp(contents) ||
        !localBrowserHandle.chatHost()
      )
        return { action: "deny" }
      return {
        action: "allow",
        overrideBrowserWindowOptions: chatOptions(),
      }
    }
    if (xSignInWebContents.has(contents)) {
      if (!isXSignInPopupURL(url)) {
        return { action: "deny" as const }
      }
      return {
        action: "allow" as const,
        overrideBrowserWindowOptions: {
          ...secureChildWindowOptions(),
          webPreferences: {
            ...createSecureWebPreferences({ devTools: !app.isPackaged }),
            session: contents.session,
          },
        },
      }
    }
    if (
      googleMessagesSignInWebContents.has(contents) ||
      discordCaptchaWebContents.has(contents)
    ) {
      return { action: "deny" as const }
    }
    return handleWindowOpen(contents, url, disposition)
  })

  contents.on("did-create-window", (window, details) => {
    if (details.frameName === CHAT_FRAME) {
      const parent = BrowserWindow.fromWebContents(contents)
      const host = localBrowserHandle.chatHost()
      if (!parent || !host) return window.destroy()
      window.webContents.on("will-navigate", (event) => event.preventDefault())
      window.webContents.on("will-redirect", (event) => event.preventDefault())
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
      bindBrowserChat(parent, window, host)
      return
    }
    if (xSignInWebContents.has(contents)) {
      xSignInWebContents.add(window.webContents)
      return
    }
    const decision = classifyWindowOpenFrom(
      contents,
      details.url,
      details.disposition
    )
    if (decision === "allow-auth-popup") {
      authNavigationWebContents.add(window.webContents)
    } else if (decision === "allow-connection-popup") {
      connectionPopupWebContents.add(window.webContents)
    }
  })

  const windowKind = () => ({
    allowAuthNavigation: authNavigationWebContents.has(contents),
    allowConnectionNavigation: connectionPopupWebContents.has(contents),
    allowGoogleMessagesSignIn: googleMessagesSignInWebContents.has(contents),
    allowXSignIn: xSignInWebContents.has(contents),
    allowDiscordCaptcha: discordCaptchaWebContents.has(contents),
  })

  contents.on("will-redirect", (event) => {
    if (
      isAllowedRedirectURL(event.url, desktopAppOrigin, event.isMainFrame, {
        ...windowKind(),
        isDesktopApp: desktopAppWebContents.has(contents),
      })
    )
      return
    event.preventDefault()
    if (!googleMessagesSignInWebContents.has(contents))
      logDesktopError("Blocked redirect", event.url)
  })

  contents.on("will-navigate", (event, navigationURL) => {
    // A background X lookup must never open an external browser.
    if (isPublicXSession(contents.session)) {
      // The lookup's will-frame-navigate guard restricts the exact X paths.
      if (!navigationURL.startsWith("https://x.com/")) event.preventDefault()
      return
    }
    const decision = classifyNavigationURL(
      navigationURL,
      desktopAppOrigin,
      windowKind()
    )

    if (decision === "allow-in-app") {
      return
    }

    event.preventDefault()
    if (decision === "open-external") {
      openExternalAllowlisted(navigationURL).catch((error) => {
        logDesktopError("Failed to open external navigation URL", error)
      })
      return
    }

    if (!googleMessagesSignInWebContents.has(contents)) {
      logDesktopError("Blocked navigation URL", navigationURL)
    }
  })

  contents.on("will-attach-webview", (event) => {
    event.preventDefault()
    logDesktopError("Blocked webview attachment")
  })

  contents.on("context-menu", (event, params) => {
    event.preventDefault()

    const canOpenLink =
      classifyWindowOpenURL(params.linkURL, desktopAppOrigin) ===
      "open-external"
    const saveKind = desktopAppWebContents.has(contents)
      ? savableMediaKind(params)
      : undefined
    const template = buildDesktopContextMenuTemplate({
      canCopy: params.editFlags.canCopy,
      canCut: params.editFlags.canCut,
      canDelete: params.editFlags.canDelete,
      canPaste: params.editFlags.canPaste,
      canRedo: params.editFlags.canRedo,
      canSelectAll: params.editFlags.canSelectAll,
      canUndo: params.editFlags.canUndo,
      hasSelection: params.selectionText.trim().length > 0,
      isEditable: params.isEditable,
      linkURL: params.linkURL,
      onCopyLink: (url) => clipboard.writeText(url),
      onOpenLink: canOpenLink
        ? (url) =>
            openExternalAllowlisted(url).catch((error) => {
              logDesktopError("Failed to open context menu link", error)
            })
        : undefined,
      onCopyImage:
        params.mediaType === "image" && params.hasImageContents
          ? () => {
              if (!contents.isDestroyed())
                contents.copyImageAt(params.x, params.y)
            }
          : undefined,
      saveMedia: saveKind && {
        kind: saveKind,
        onSave: () => {
          if (!contents.isDestroyed()) contents.downloadURL(params.srcURL)
        },
      },
      spellingSuggestions: params.dictionarySuggestions,
      onReplaceMisspelling: (suggestion) => {
        if (!contents.isDestroyed()) contents.replaceMisspelling(suggestion)
      },
    })
    if (template.length === 0) return

    Menu.buildFromTemplate(template).popup({
      window: BrowserWindow.fromWebContents(contents) ?? undefined,
    })
  })
}

// Paste in the live computer panel reads the clipboard on click. Electron has
// no built-in permission prompt, so ask the user instead of silently denying.
const clipboardReadConsent = createClipboardReadConsent(
  async (webContents: WebContents) => {
    const window = BrowserWindow.fromWebContents(webContents)
    if (!window || window.isDestroyed()) return false
    const result = await dialog.showMessageBox(window, {
      type: "question",
      title: CLIPBOARD_READ_PROMPT_COPY.title,
      message: CLIPBOARD_READ_PROMPT_COPY.message,
      detail: CLIPBOARD_READ_PROMPT_COPY.detail,
      buttons: [...CLIPBOARD_READ_PROMPT_COPY.buttons],
      // Enter must not grant access by accident: Allow is a deliberate click.
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    return result.response === 1
  }
)

function installSessionGuards(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: app.isPackaged
        ? withDesktopContentSecurityPolicy(
            details.responseHeaders,
            details.url,
            desktopAppOrigin
          )
        : details.responseHeaders,
    })
  })

  session.defaultSession.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin, details) => {
      if (!webContents || !desktopAppWebContents.has(webContents)) {
        return false
      }

      if (
        isDesktopClipboardReadConsentRequest({
          desktopAppOrigin: desktopAppOrigin,
          isMainFrame: details.isMainFrame,
          permission,
          requestingOrigin,
          requestingUrl: details.requestingUrl,
          securityOrigin: details.securityOrigin,
          webContentsUrl: webContents.getURL(),
        })
      ) {
        return clipboardReadConsent.isGranted()
      }

      return shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: desktopAppOrigin,
        isMainFrame: details.isMainFrame,
        mediaType: details.mediaType,
        permission,
        requestingOrigin,
        requestingUrl: details.requestingUrl,
        securityOrigin: details.securityOrigin,
        webContentsUrl: webContents.getURL(),
      })
    }
  )

  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      const mediaTypes =
        "mediaTypes" in details ? details.mediaTypes : undefined
      const securityOrigin =
        "securityOrigin" in details ? details.securityOrigin : undefined

      if (
        desktopAppWebContents.has(webContents) &&
        isDesktopClipboardReadConsentRequest({
          desktopAppOrigin: desktopAppOrigin,
          isMainFrame: details.isMainFrame,
          permission,
          requestingUrl: details.requestingUrl,
          securityOrigin,
          webContentsUrl: webContents.getURL(),
        })
      ) {
        void clipboardReadConsent.request(webContents).then(callback)
        return
      }

      callback(
        desktopAppWebContents.has(webContents) &&
          shouldGrantDesktopPermissionRequest({
            desktopAppOrigin: desktopAppOrigin,
            isMainFrame: details.isMainFrame,
            mediaTypes,
            permission,
            requestingUrl: details.requestingUrl,
            securityOrigin,
            webContentsUrl: webContents.getURL(),
          })
      )
    }
  )

  app.on("web-contents-created", (_event, contents) => {
    installNavigationGuards(contents)
  })
}

function sendDesktopCommand(command: DesktopCommand): void {
  const focusedCandidate = BrowserWindow.getFocusedWindow()
  const focused =
    (focusedCandidate &&
    !focusedCandidate.isDestroyed() &&
    desktopAppWebContents.has(focusedCandidate.webContents)
      ? focusedCandidate
      : null) ??
    BrowserWindow.getAllWindows().find(
      (win) => !win.isDestroyed() && desktopAppWebContents.has(win.webContents)
    )
  if (focused && !focused.isDestroyed()) {
    focused.show()
    focused.focus()
  }
  const target = focused ?? createMainWindow()
  const deliver = () => {
    if (
      !target.isDestroyed() &&
      desktopAppWebContents.has(target.webContents)
    ) {
      target.webContents.send("desktop:command", command)
    }
  }
  if (!focused || target.webContents.isLoadingMainFrame()) {
    target.webContents.once("did-finish-load", deliver)
  } else {
    deliver()
  }
}

/** The launcher bar. Mac only: it lists .app bundles and floats as an NSPanel. */
const launcher =
  process.platform === "darwin"
    ? registerLauncher({
        page: join(desktopMainDir, "launcher/index.html"),
        preload: join(desktopMainDir, "../preload/launcher.cjs"),
        computerHelper: computerHelperPath(),
        boxPicker: join(desktopMainDir, "boxes"),
        cipher: safeStorage,
        computer: () => getSharedComputerService() as unknown as ChatComputer,
        askAccessibility: (onClose) => {
          void shell.openExternal(SYSTEM_SETTINGS_PANES.accessibility)
          return showComputerPermissionPanel({
            owner: null,
            pane: "accessibility",
            helperPath: getSharedComputerService().paths.app,
            settingsFinder: computerHelperPath(),
            assets: join(desktopMainDir, "permissions"),
            onClose,
            logError: logDesktopError,
          })
        },
        trustedSender,
        openAppWindow: () => {
          const window =
            openDittoWindows().find((win) =>
              desktopAppWebContents.has(win.webContents)
            ) ?? createMainWindow()
          if (window.isMinimized()) window.restore()
          window.show()
          window.focus()
        },
        isQuitting: () => quitting,
        logError: logDesktopError,
        log: (message) => desktopLogger.log(message),
      })
    : undefined

let menuStopped = false
function createAppMenu(onCheckUpdates?: () => void): void {
  menuStopped =
    process.platform === "darwin" && computerKillSwitch.getStatus().localStopped
  const template = buildDesktopMenuTemplate({
    appName: app.name,
    isMac: process.platform === "darwin",
    isPackaged: app.isPackaged,
    onCommand: sendDesktopCommand,
    onTraverseHistory: (offset, windowId) => {
      const window =
        windowId === undefined
          ? BrowserWindow.getFocusedWindow()
          : BrowserWindow.fromId(windowId)
      if (!window || !desktopAppWebContents.has(window.webContents)) return
      const history = window.webContents.navigationHistory
      if (history.canGoToOffset(offset)) history.goToOffset(offset)
    },
    onCheckUpdates,
    onOpenLauncher: launcher?.open,
    onResumeLocalComputer: menuStopped
      ? () => {
          try {
            computerKillSwitch.resumeLocally()
          } catch (error) {
            logDesktopError("App-menu resume failed", error)
            dialog.showErrorBox(
              "Could not resume",
              "Try again in Ditto settings."
            )
          }
        }
      : undefined,
    onStopLocalComputer: () => {
      void computerKillSwitch.triggerLocalStop("app_menu").catch((error) => {
        logDesktopError("App-menu STOP local computer failed", error)
      })
    },
    onOpenDocs: () => {
      openExternalAllowlisted("https://heyditto.ai/docs").catch((error) => {
        logDesktopError("Failed to open docs", error)
      })
    },
  })

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

interface DesktopAppWindowOptions {
  /** A pop-out thread window: its own URL and size, and no saved bounds. */
  threadWindow?: { url: URL; parent?: BrowserWindow | null }
}

function createMainWindow(
  options: DesktopAppWindowOptions = {}
): BrowserWindow {
  const threadWindow = options.threadWindow
  const windowState = threadWindow
    ? threadWindowBounds(threadWindow.parent)
    : readWindowState()
  const iconPath = getAppIconPath()

  const mainWindow = new BrowserWindow({
    backgroundColor:
      nativeColors.carbon[nativeTheme.shouldUseDarkColors ? "dark" : "light"][
        "--ditto-canvas"
      ].hex,
    height: windowState.height,
    icon: existsSync(iconPath) ? iconPath : undefined,
    minHeight: threadWindow ? THREAD_WINDOW_MIN_SIZE.height : 640,
    minWidth: threadWindow ? THREAD_WINDOW_MIN_SIZE.width : 900,
    show: false,
    title: "Ditto",
    width: windowState.width,
    x: windowState.x,
    y: windowState.y,
    webPreferences: createSecureWebPreferences({
      devTools: !app.isPackaged,
      preload: getPreloadPath(),
    }),
  })
  desktopAppWebContents.add(mainWindow.webContents)
  mainWindow.once("closed", () => {
    if (
      !BrowserWindow.getAllWindows().some(
        (win) =>
          !win.isDestroyed() && desktopAppWebContents.has(win.webContents)
      )
    ) {
      messagesWeb.detach()
    }
  })

  // Local opt-in only. The isolated preload sends only numeric timings.
  if (
    process.platform === "darwin" &&
    existsSync(join(app.getPath("logs"), "agent-paint.enabled"))
  ) {
    mainWindow.webContents.ipc.handle(
      "desktop:agent-paint",
      (event, sample: unknown) => {
        if (!trustedSender(event)) return
        const message = formatAgentPaint(sample)
        if (message) desktopLogger.log(message)
      }
    )
    mainWindow.webContents.on("dom-ready", () => {
      mainWindow.webContents.send("desktop:observe-agent-paint")
    })
  }

  // Keep the native window title independent of the web page's title.
  mainWindow.on("page-title-updated", (event) => event.preventDefault())

  installUnloadConfirmation(mainWindow, {
    confirm: (window, options) => dialog.showMessageBoxSync(window, options),
    isHandledElsewhere: isClosingForRestart,
  })

  // A pop-out's size is its own; the main window's saved bounds stay put.
  if (!threadWindow) installWindowStatePersistence(mainWindow)

  mainWindow.once("ready-to-show", () => {
    mainWindow.show()
  })

  mainWindow.webContents.on(
    "did-fail-load",
    (_event, code, description, url) => {
      logDesktopError(`Failed to load ${url}: ${code} ${description}`)
    }
  )

  void mainWindow.loadURL((threadWindow?.url ?? desktopAppURL).toString())

  return mainWindow
}

/** A pop-out opens offset from the window that asked for it. */
function threadWindowBounds(parent?: BrowserWindow | null): {
  height: number
  width: number
  x?: number
  y?: number
} {
  const size = { ...THREAD_WINDOW_SIZE }
  if (!parent || parent.isDestroyed()) return size
  const bounds = parent.getBounds()
  return { ...size, x: bounds.x + 48, y: bounds.y + 48 }
}

const threadWindows = new ThreadWindowRegistry<BrowserWindow>()

ipcMain.handle("desktop:open-thread-window", (event, threadId: unknown) => {
  if (!trustedSender(event)) return false
  const id = normalizeThreadWindowId(threadId)
  if (!id) return false
  const existing = threadWindows.get(id)
  if (existing) {
    if (existing.isMinimized()) existing.restore()
    existing.show()
    existing.focus()
    return true
  }
  const window = createMainWindow({
    threadWindow: {
      url: threadWindowURL(desktopAppURL, id),
      parent: BrowserWindow.fromWebContents(event.sender),
    },
  })
  threadWindows.set(id, window)
  window.once("closed", () => threadWindows.delete(id, window))
  return true
})

ipcMain.handle("desktop:passkey-settings", async (event) => {
  if (!trustedSender(event) || !desktopAppWebContents.has(event.sender))
    return false
  const parent = BrowserWindow.fromWebContents(event.sender)
  if (!parent) return false
  const { openPasskeyWindow } = await import("./identity/passkeyWindow")
  return openPasskeyWindow(parent, desktopReleaseChannel ?? "")
})

ipcMain.handle("desktop:open-external", async (event, url: unknown) => {
  if (!trustedSender(event)) return { error: "Unauthorized", ok: false }
  if (typeof url !== "string") {
    return { error: "URL must be a string", ok: false }
  }

  const ok = await openExternalAllowlisted(url)
  return ok
    ? { ok: true }
    : { error: "URL is not allowlisted for external navigation", ok: false }
})

// MCP OAuth loopback relay (backend docs/mcp-oauth-loopback-relay.md): a
// one-shot 127.0.0.1 listener that redirects the authorization response to
// Ditto's callback, for connectors whose authorization server only accepts
// loopback redirects.
ipcMain.handle(
  "desktop:oauth-loopback-start",
  async (event, apiBase: unknown) => {
    if (!trustedSender(event)) return { error: "Unauthorized", ok: false }
    return startOAuthLoopback(apiBase)
  }
)

ipcMain.handle(
  "desktop:oauth-loopback-expect",
  (event, port: unknown, state: unknown) => {
    if (!trustedSender(event)) return { error: "Unauthorized", ok: false }
    return expectOAuthLoopbackState(port, state)
      ? { ok: true }
      : { error: "No relay for that port", ok: false }
  }
)

ipcMain.handle("desktop:oauth-loopback-stop", (event, port: unknown) => {
  if (!trustedSender(event)) return { error: "Unauthorized", ok: false }
  stopOAuthLoopback(port)
  return { ok: true }
})

ipcMain.handle("desktop:clear-auth-session", async (event) => {
  if (!trustedSender(event)) {
    logDesktopError(
      "Blocked desktop auth session cleanup from untrusted sender"
    )
    return { error: "Unauthorized desktop auth session cleanup", ok: false }
  }

  endMessagesSession()
  let authSessionCleared = false
  try {
    await clearDesktopAuthProviderSessionData()
    // In machine mode the signed-out account's grants were revoked by
    // onAccountForgotten; the computer keeps its connector sessions.
    await teardownChatConnectorsForAccountChange(
      {
        machineMode: machineChatConnectorsEnabled(),
        isQuitting: () => quitting,
        runtime: channelRuntime,
        clearGoogleMessagesVault: () =>
          new GoogleMessagesVault(getLocalChannelsDir(), safeStorage).clear(),
        log: logDesktopError,
      },
      "sign-out"
    )
    authSessionCleared = true
    return { ok: true }
  } catch (error) {
    logDesktopError("Failed to clear desktop auth provider session data", error)
    return { error: "Failed to clear desktop auth session", ok: false }
  } finally {
    if (authSessionCleared) {
      try {
        getDesktopSessionPersistence().clearActiveAccount()
      } catch (error) {
        logDesktopError("Failed to clear active desktop account state", error)
      }
    }
    await clearPlaidLocalForSignOut()
    await clearAgentTraceBackupForSignOut()
    await clearXLocalAuthForSignOut()
    await clearInstagramLocalForSignOut()
  }
})

let pendingBrowserSignIn: BrowserSignInHandle | null = null
let pendingDittoSignIn: DittoAuthSignInHandle | null = null
let pendingDesktopOAuth: {
  flowId: string | null
  handle: DesktopOAuthAuthorizeHandle
} | null = null

ipcMain.handle("desktop:oauth-authorize", async (event, options: unknown) => {
  if (quitting || !trustedSender(event)) {
    return { ok: false, code: "failed" }
  }
  const request =
    typeof options === "object" && options !== null
      ? (options as {
          authorizationUrl?: unknown
          redirectUri?: unknown
          flowId?: unknown
          mode?: unknown
          fallbackToPopup?: unknown
        })
      : {}
  if (
    typeof request.authorizationUrl !== "string" ||
    typeof request.redirectUri !== "string"
  ) {
    return { ok: false, code: "invalid" }
  }
  const flowId =
    typeof request.flowId === "string" && request.flowId.trim()
      ? request.flowId.trim()
      : null
  const mode = request.mode === "system-browser" ? "system-browser" : "popup"
  const fallbackToPopup = request.fallbackToPopup === true

  pendingDesktopOAuth?.handle.cancel()
  const parent = BrowserWindow.fromWebContents(event.sender)
  const handle = startDesktopOAuthAuthorize({
    authorizationUrl: request.authorizationUrl,
    redirectUri: request.redirectUri,
    desktopAppOrigin,
    isPackaged: app.isPackaged,
    allowLoopbackRedirect: !app.isPackaged || areSmokeHooksEnabled(),
    mode,
    fallbackToPopup,
    parent,
    openExternal: async (url) => {
      if (!recordExternalOpenForSmoke(url)) await shell.openExternal(url)
    },
    registerWebContents: (contents) => {
      connectionPopupWebContents.add(contents)
    },
    logError: logDesktopError,
  })
  const entry = { flowId, handle }
  pendingDesktopOAuth = entry
  const result = await handle.result
  if (pendingDesktopOAuth === entry) pendingDesktopOAuth = null

  if (result.ok && parent && !parent.isDestroyed()) {
    if (parent.isMinimized()) parent.restore()
    parent.show()
    parent.focus()
    app.focus({ steal: true })
  }
  return result
})

ipcMain.handle("desktop:oauth-authorize-cancel", (event, flowId?: unknown) => {
  if (!trustedSender(event)) return { ok: false }
  if (!pendingDesktopOAuth) return { ok: true }
  if (typeof flowId === "string" && flowId.trim()) {
    if (pendingDesktopOAuth.flowId !== flowId.trim()) {
      return { ok: true }
    }
  }
  pendingDesktopOAuth.handle.cancel()
  return { ok: true }
})

// Single-button "Sign in with Ditto" runs through auth.heyditto.ai in the
// default browser so Desktop never duplicates OAuth providers or login forms.
ipcMain.handle("desktop:ditto-sign-in", async (event, options: unknown) => {
  if (!trustedSender(event)) return { ok: false, code: "failed" }
  const request =
    typeof options === "object" && options !== null
      ? (options as { pairingCode?: unknown })
      : {}
  const { pairingCode } = request
  if (
    typeof pairingCode !== "string" ||
    !PAIRING_CODE_PATTERN.test(pairingCode)
  ) {
    return { ok: false, code: "failed" }
  }

  pendingBrowserSignIn?.cancel()
  pendingDittoSignIn?.cancel()
  const authOrigin = resolveDesktopAuthOrigin(
    desktopAppOrigin,
    process.env.DITTO_DESKTOP_AUTH_URL,
    desktopReleaseChannel
  )
  const handle = startDittoAuthSignIn({
    authOrigin,
    pairingCode,
    openExternal: async (url) => {
      if (!recordExternalOpenForSmoke(url)) await shell.openExternal(url)
    },
  })
  pendingDittoSignIn = handle
  const result = await handle.result
  if (pendingDittoSignIn === handle) pendingDittoSignIn = null

  if (result.ok) {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    }
    app.focus({ steal: true })
  } else if (result.code === "failed") {
    logDesktopError(
      "Ditto auth.heyditto.ai sign-in in the default browser failed"
    )
  }
  return result
})

ipcMain.handle("desktop:ditto-sign-in-cancel", (event) => {
  if (!trustedSender(event)) return { ok: false }
  pendingDittoSignIn?.cancel()
  return { ok: true }
})

// Social sign-in happens in the default browser so it reuses the person's
// existing provider session; see browserSignIn.ts.
ipcMain.handle("desktop:browser-sign-in", async (event, options: unknown) => {
  if (!trustedSender(event)) return { ok: false, code: "failed" }
  const request =
    typeof options === "object" && options !== null
      ? (options as { provider?: unknown; pairingCode?: unknown })
      : {}
  const { provider, pairingCode } = request
  if (
    !isBrowserSignInProvider(provider) ||
    typeof pairingCode !== "string" ||
    !PAIRING_CODE_PATTERN.test(pairingCode)
  ) {
    return { ok: false, code: "failed" }
  }

  pendingBrowserSignIn?.cancel()
  pendingDittoSignIn?.cancel()
  const handle = startBrowserSignIn({
    appOrigin: resolveDesktopHostedAppOrigin(
      desktopAppOrigin,
      desktopReleaseChannel
    ),
    provider,
    pairingCode,
    openExternal: async (url) => {
      if (!recordExternalOpenForSmoke(url)) await shell.openExternal(url)
    },
  })
  pendingBrowserSignIn = handle
  const result = await handle.result
  if (pendingBrowserSignIn === handle) pendingBrowserSignIn = null

  if (result.ok) {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    }
    app.focus({ steal: true })
  } else if (result.code === "failed") {
    logDesktopError(`${provider} sign-in in the default browser failed`)
  }
  return result
})

ipcMain.handle("desktop:browser-sign-in-cancel", (event) => {
  if (!trustedSender(event)) return { ok: false }
  pendingBrowserSignIn?.cancel()
  return { ok: true }
})

ipcMain.handle(
  "desktop:google-messages-sending",
  async (event, id: unknown, enabled: unknown) => {
    const owner = messagesOwner
    const valid = () =>
      !quitting &&
      trustedSender(event) &&
      owner &&
      messagesOwner === owner &&
      owner === activeDesktopUid &&
      messagesWeb.activeAccountId() === id
    try {
      if (typeof id !== "string" || typeof enabled !== "boolean" || !valid())
        return false
      if (enabled) {
        const answer = await dialog.showMessageBox({
          type: "question",
          message: "Allow sending from Ditto?",
          detail:
            "You and authorized agents can send texts to any existing Google Messages chat on this account without another confirmation. Carrier charges may apply. Turn this off in Google Messages → Account.",
          buttons: ["Cancel", "Allow sending"],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        })
        if (answer.response !== 1 || !valid()) return false
      }
      messagesWeb.setSending(id, enabled)
      return true
    } catch {
      return false
    }
  }
)

ipcMain.handle("desktop:google-messages-window", async (event) => {
  if (
    quitting ||
    !trustedSender(event) ||
    !messagesOwner ||
    messagesOwner !== activeDesktopUid
  )
    return { ok: false }
  try {
    const ok = await messagesWindow.open(messagesOwner, (contents) => {
      googleMessagesSignInWebContents.add(contents)
    })
    return { ok }
  } catch {
    return { ok: false }
  }
})

// Google Messages Account pairing: opens an isolated in-memory sign-in window
// and returns only the filtered Google auth cookies so the renderer can start
// emoji pairing through Ditto's hosted backend (no AGPL code in Desktop).
ipcMain.handle("desktop:google-messages-sign-in", async (event) => {
  if (quitting || !trustedSender(event)) return { ok: false, code: "failed" }
  try {
    const parent = BrowserWindow.fromWebContents(event.sender)
    const result = await signInToGoogleMessages({
      parent,
      logError: logDesktopError,
      registerWebContents: (contents) => {
        googleMessagesSignInWebContents.add(contents)
      },
    })
    if (result.ok && parent && !parent.isDestroyed()) {
      if (parent.isMinimized()) parent.restore()
      parent.show()
      app.focus({ steal: true })
    }
    return result
  } catch (error) {
    logDesktopError("Google Messages sign-in window failed", error)
    return { ok: false, code: "failed" }
  }
})

ipcMain.handle("desktop:google-messages-sign-in-cancel", (event) => {
  if (!trustedSender(event)) return { ok: false }
  cancelGoogleMessagesSignIn("closed")
  return { ok: true }
})

// Sign in with Bittensor offers "Sign with btcli" only where btcli is
// installed. A file lookup on PATH: nothing runs and no wallet is read.
ipcMain.handle("desktop:bittensor-btcli", async (event) => {
  if (!trustedSender(event)) return { ok: false, available: false }
  try {
    return { ok: true, available: await btcliAvailable() }
  } catch (error) {
    logDesktopError("btcli lookup failed", error)
    return { ok: false, available: false }
  }
})

ipcMain.handle("desktop:smoke-persist-window-state", (event) => {
  if (!areSmokeHooksEnabled()) {
    return { error: "Desktop smoke hooks are disabled", ok: false }
  }

  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window || window.isDestroyed()) {
    return { error: "No active BrowserWindow for smoke persistence", ok: false }
  }

  persistWindowState(window)
  return { ok: true }
})

// The renderer's update button. Builds without the updater (development,
// staging, unsigned) answer null and the button stays hidden.
let desktopUpdater: DesktopUpdaterHandle | undefined
ipcMain.handle("desktop:update", (event, method: unknown, arg?: unknown) => {
  if (!trustedSender(event)) return null
  return desktopUpdater?.handle(method, event.sender, arg) ?? null
})

// Handle `ditto://open-browser` handoffs from Ditto Browser.app (DITTO-3617).
// Registered before app.whenReady() so macOS cold-launch open-url events are
// captured and routed through BrowserRuntime once Ditto Desktop is ready.
function forwardBrowserLaunchUrl(rawUrl: string): void {
  if (!parseDittoBrowserLaunchUrl(rawUrl).ok) return
  const run = () => {
    void localBrowserHandle
      .handleOpenBrowserUrl(rawUrl)
      .then((result) => {
        if (!result.ok && result.code !== "ignored") {
          logDesktopError(
            `Ditto Browser launch handoff did not complete (${result.code})`,
            result.error
          )
        }
      })
      .catch((error) => {
        logDesktopError("Failed to handle ditto://open-browser handoff", error)
      })
  }
  if (app.isReady()) {
    run()
  } else {
    void app.whenReady().then(run)
  }
}

app.on("open-url", (event, url) => {
  if (parseDesktopOAuthCallbackUrl(url).ok) {
    event.preventDefault()
    pendingDesktopOAuth?.handle.handleCallbackUrl?.(url)
    return
  }
  if (!parseDittoBrowserLaunchUrl(url).ok) return
  event.preventDefault()
  forwardBrowserLaunchUrl(url)
})

function getBundledRendererRoot(): string {
  return app.isPackaged
    ? join(app.getAppPath(), "dist-renderer")
    : resolve(desktopMainDir, "../../build")
}

function installBundledRendererProtocol(): void {
  if (desktopAppURL.protocol !== `${BUNDLED_APP_SCHEME}:`) return
  const rendererRoot = getBundledRendererRoot()
  if (!existsSync(join(rendererRoot, "index.html"))) {
    logDesktopError(
      `Bundled desktop renderer is missing index.html at ${rendererRoot}`
    )
  }
  registerBundledRendererProtocol(protocol, {
    contentSecurityPolicy: getDesktopContentSecurityPolicy(),
    logError: logDesktopError,
    rendererRoot,
  })
}

if (hasSingleInstanceLock) {
  app.whenReady().then(async () => {
    app.setAppUserModelId("ai.omniaura.ditto.desktop")
    app.setName("Ditto")
    app.setAppLogsPath(join(app.getPath("userData"), "logs"))
    if (
      process.platform === "win32" &&
      app.isPackaged &&
      !app.isDefaultProtocolClient("ditto")
    ) {
      app.setAsDefaultProtocolClient("ditto")
    }

    const initialBrowserLaunchUrl = extractDittoBrowserLaunchUrlFromArgv(
      process.argv
    )
    if (initialBrowserLaunchUrl) {
      forwardBrowserLaunchUrl(initialBrowserLaunchUrl)
    }

    // A cold-start ditto://oauth/callback cannot match an in-memory pending
    // desktop OAuth flow (expected state and redirect URI are bound to the
    // initiating process). Refuse unsolicited cold-start callbacks rather than
    // accepting unverified OAuth codes across process restarts.
    if (extractDesktopOAuthCallbackUrlFromArgv(process.argv)) {
      logDesktopError(
        "Ignored cold-start ditto://oauth/callback because no OAuth flow is active in this process"
      )
    }

    installCrashLogging()
    powerMonitor.on("suspend", () => {
      channelRuntime?.stopRelayForSuspend?.()
    })
    // Before any window can start a local runtime that opens these databases.
    await legacyImport.runPending()
    installBundledRendererProtocol()
    installSessionGuards()
    const releaseBuild = {
      releaseChannel:
        typeof __DITTO_DESKTOP_RELEASE_CHANNEL__ === "string"
          ? __DITTO_DESKTOP_RELEASE_CHANNEL__
          : "",
      signedBuild:
        typeof __DITTO_DESKTOP_SIGNED_RELEASE__ === "boolean" &&
        __DITTO_DESKTOP_SIGNED_RELEASE__,
      appOrigin: desktopAppOrigin,
      logError: logDesktopError,
    }
    featurePauses = installFeaturePauses(releaseBuild)
    const updater = installDesktopUpdater({
      nativeRequire,
      ...releaseBuild,
      activityRegistry: localActivityRegistry,
      getSystemIdleTimeSeconds: () => powerMonitor.getSystemIdleTime(),
      onRestoreAfterIdleAbort: () => {
        if (openDittoWindows().length === 0) {
          createMainWindow()
        }
      },
      userDataDir: app.getPath("userData"),
    })
    desktopUpdater = updater
    createAppMenu(updater?.check)
    createMainWindow()
    void launcher?.start()
    // Warm Widevine CDM in the background after the main window is created so
    // cold startup and offline launches are never blocked.
    void ensureWidevineReady()

    app.on("activate", () => {
      if (openDittoWindows().length === 0) {
        createMainWindow()
      }
    })
  })
}

app.on("will-quit", () => {
  desktopLogger.flush()
})

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit()
  }
})
