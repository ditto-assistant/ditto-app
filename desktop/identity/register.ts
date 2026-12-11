import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  powerMonitor,
  safeStorage,
  session,
} from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import * as NodeServices from "@effect/platform-node/NodeServices"
import * as Effect from "effect/Effect"
import { createRequire } from "node:module"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { readDeviceNetworkStatus } from "../transport/status"
import {
  disableTailscaleServe,
  ensureTailscaleServe,
} from "../transport/tailscale"
import { AccountVault, redactSecrets } from "./accountVault"
import { resolveDesktopApiBase } from "./apiBase"
import { createMacOSSecureEnclaveHelper, DeviceKeyStore } from "./deviceKey"
import {
  type ComputerUseCapabilitiesSnapshot,
  DesktopIdentity,
  type DesktopPresenceState,
  IdentityError,
} from "./identityService"
import {
  choosePasskeyAccount,
  passkeyAccountLabel,
  touchIdKeychainGroup,
} from "./passkeys"
import type { TailscaleControl } from "./tailnet"

export const DESKTOP_IDENTITY_CHANNEL = "desktop:identity"
export const DESKTOP_IDENTITY_EVENT = "desktop:identity-event"

declare const __DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP__: string | undefined

function installPasskeySupport(options: {
  desktopAppOrigin: string
  authProviderOrigins: readonly string[]
  smokeHooks: boolean
  log(message: string, error?: unknown): void
}): void {
  const group = touchIdKeychainGroup(
    process.env.DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP ||
      (typeof __DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP__ === "string"
        ? __DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP__
        : undefined)
  )
  if (process.platform === "darwin" && group) {
    try {
      app.configureWebAuthn({
        touchID: { keychainAccessGroup: group, promptReason: "sign in to $1" },
      })
    } catch (error) {
      options.log("Touch ID passkeys could not be enabled", error)
    }
  }
  session.defaultSession.on(
    "select-webauthn-account",
    (_event, details, callback) => {
      let settled = false
      const settle = (credentialId?: string) => {
        if (settled) return
        settled = true
        callback(credentialId)
      }
      void choosePasskeyAccount({
        origin: details.frame?.origin,
        relyingPartyId: details.relyingPartyId,
        accounts: details.accounts,
        desktopAppOrigin: options.desktopAppOrigin,
        authProviderOrigins: options.authProviderOrigins,
        ask: async (relyingPartyId, accounts) => {
          // The disposable smoke profile cannot click a native dialog.
          if (
            options.smokeHooks &&
            process.env.DITTO_DESKTOP_SMOKE_PASSKEY_CHOICE === "first"
          )
            return 0
          const window =
            BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
          const buttons = [...accounts.map(passkeyAccountLabel), "Cancel"]
          const options_ = {
            type: "question" as const,
            title: "Choose a passkey",
            message: `Sign in to ${relyingPartyId} with a passkey`,
            buttons,
            cancelId: buttons.length - 1,
            defaultId: 0,
            noLink: true,
          }
          const result = window
            ? await dialog.showMessageBox(window, options_)
            : await dialog.showMessageBox(options_)
          return result.response === buttons.length - 1 ? null : result.response
        },
      }).then(settle, (error) => {
        options.log("Passkey chooser failed", error)
        settle()
      })
    }
  )
}

export interface DesktopIdentityHandle {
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
  signEgressChallenge(uid: string, challenge: string): Promise<string | null>
  signComputerRelayChallenge(
    uid: string,
    challenge: string
  ): Promise<string | null>
  handleEgressRevoked(uid: string): void
}

const IDLE_THRESHOLD_SECONDS = 300
const IDLE_POLL_INTERVAL_MS = 30_000

export function registerDesktopIdentity(options: {
  trustedSender(event: IpcMainInvokeEvent): boolean
  isQuitting(): boolean
  appWebContents: WeakSet<WebContents>
  log(message: string, error?: unknown): void
  openExternal(url: string): Promise<boolean>
  selectedWorkspace(): string | null
  smokeHooks: boolean
  desktopAppOrigin: string
  authProviderOrigins: readonly string[]
  onAccountSwitch?: () => Promise<void> | void
  shouldSkipInitialAccountSwitch?: (incomingUid: string | null) => boolean
  onAccountActivated?: (uid: string) => Promise<void> | void
  onAccountSignedOut?: (uid: string) => Promise<void> | void
  onAccountForgotten?: (uid: string) => Promise<void> | void
  setSessionPersistenceEnabled?: (
    enabled: boolean,
    activeUid: string | null
  ) => Promise<{ enabled: boolean }> | { enabled: boolean }
  /** Ditto-started coding sessions (sessionStart.ts), handed to the host connection. */
  sessionStartHost?: () => unknown
  /** Stops sessions started here when the account's services stop. */
  stopAccountSessions?: () => void
}): DesktopIdentityHandle {
  void app.whenReady().then(() => installPasskeySupport(options))
  const runtimeDir = app.isPackaged
    ? join(app.getAppPath(), "desktop/runtime")
    : resolve(dirname(fileURLToPath(import.meta.url)), "../../desktop/runtime")
  const load = createRequire(import.meta.url)
  const nativeModule = (name: string) => load(join(runtimeDir, "src", name))
  let identity: DesktopIdentity | undefined
  let latestComputerUseCapabilities: ComputerUseCapabilitiesSnapshot | null =
    null
  let latestPresence: DesktopPresenceState = "online"
  let idlePollTimer: ReturnType<typeof setInterval> | undefined

  const getDeviceId = (): string => {
    try {
      const { readOrCreateDesktopDeviceId } = load(
        join(runtimeDir, "egress-tunnel-host.cjs")
      ) as { readOrCreateDesktopDeviceId(dir: string): string }
      return readOrCreateDesktopDeviceId(app.getPath("userData"))
    } catch {
      return ""
    }
  }

  const updatePresence = (state: DesktopPresenceState) => {
    latestPresence = state
    identity?.setPresence(state)
  }

  void app.whenReady().then(() => {
    let screenLocked = false
    const attendedPresence = (): DesktopPresenceState => {
      try {
        return powerMonitor.getSystemIdleTime() >= IDLE_THRESHOLD_SECONDS
          ? "idle"
          : "online"
      } catch {
        return "online"
      }
    }
    powerMonitor.on("suspend", () => updatePresence("asleep"))
    powerMonitor.on("resume", () =>
      updatePresence(screenLocked ? "locked" : attendedPresence())
    )
    powerMonitor.on("lock-screen", () => {
      screenLocked = true
      updatePresence("locked")
    })
    powerMonitor.on("unlock-screen", () => {
      screenLocked = false
      updatePresence(attendedPresence())
    })
    idlePollTimer = setInterval(() => {
      if (latestPresence === "asleep" || latestPresence === "locked") return
      try {
        const idleSeconds = powerMonitor.getSystemIdleTime()
        if (
          idleSeconds >= IDLE_THRESHOLD_SECONDS &&
          latestPresence !== "idle"
        ) {
          updatePresence("idle")
        } else if (
          idleSeconds < IDLE_THRESHOLD_SECONDS &&
          latestPresence === "idle"
        ) {
          updatePresence("online")
        }
      } catch {
        /* Ignore platform idle query errors. */
      }
    }, IDLE_POLL_INTERVAL_MS)
    idlePollTimer.unref?.()
  })

  const emit = (event: unknown) => {
    for (const window of BrowserWindow.getAllWindows())
      if (options.appWebContents.has(window.webContents))
        window.webContents.send(DESKTOP_IDENTITY_EVENT, event)
  }
  const tailscale: TailscaleControl = {
    status: () => readDeviceNetworkStatus(),
    serve: (localPort, servePort) =>
      Effect.runPromise(
        ensureTailscaleServe({ localPort, servePort }).pipe(
          Effect.provide(NodeServices.layer)
        )
      ),
    serveOff: (servePort) =>
      Effect.runPromise(
        disableTailscaleServe({ servePort }).pipe(
          Effect.provide(NodeServices.layer)
        )
      ),
  }

  const getIdentity = () => {
    if (identity) return identity
    const { DesktopDevices } = nativeModule("devices.cjs")
    const { EngineMaintenance } = nativeModule("maintenance.cjs")
    const { binaryFor } = nativeModule("code-providers.cjs")
    const ws = nativeModule("ws.cjs")
    // remote.cjs resolves the bundled CLI when it loads; load it only on use.
    const remote = () => nativeModule("remote.cjs")
    let remoteHost: { child?: unknown } | null = null
    const maintenance = new EngineMaintenance({
      busy: () => Boolean(remoteHost?.child),
      onStatus: () => {},
    })
    const vault = new AccountVault(
      join(app.getPath("userData"), "desktop-identity"),
      safeStorage
    )
    const seBinaryPath = app.isPackaged
      ? join(process.resourcesPath, "channel-sidecars", "ditto-device-key")
      : join(runtimeDir, "native", "bin", "ditto-device-key")
    const deviceKeyStore = new DeviceKeyStore(
      vault,
      createMacOSSecureEnclaveHelper(seBinaryPath)
    )
    identity = new DesktopIdentity({
      vault,
      deviceKeyStore,
      getDeviceId,
      apiBase: resolveDesktopApiBase(
        process.env.DITTO_DESKTOP_API_BASE,
        options.smokeHooks
      ),
      version: app.getVersion(),
      emit,
      createDevices: (deviceOptions) =>
        new DesktopDevices({
          ...deviceOptions,
          sessionStart: options.sessionStartHost?.() ?? null,
        }),
      createRemote: (onStatus, stateDir) => {
        const { RemoteHost } = remote()
        remoteHost = new RemoteHost(onStatus, stateDir)
        return remoteHost as never
      },
      runCli: (args, cliOptions) => remote().runCli(args, cliOptions),
      cliAvailable: () => {
        try {
          return remote().cliAvailable()
        } catch {
          return false
        }
      },
      maintenance,
      binaryFor,
      selectedWorkspace: options.selectedWorkspace,
      homeDir: homedir(),
      openExternal: options.openExternal,
      tailscale,
      ws,
      allowLoopbackPeers: options.smokeHooks,
      onAccountSwitch: options.onAccountSwitch,
      shouldSkipInitialAccountSwitch: options.shouldSkipInitialAccountSwitch,
      onAccountActivated: options.onAccountActivated,
      onAccountSignedOut: options.onAccountSignedOut,
      onAccountForgotten: options.onAccountForgotten,
      setSessionPersistenceEnabled: options.setSessionPersistenceEnabled,
      stopAccountSessions: options.stopAccountSessions,
    })
    if (latestComputerUseCapabilities) {
      identity.updateComputerUseCapabilities(latestComputerUseCapabilities)
    }
    identity.setPresence(latestPresence)
    return identity
  }

  ipcMain.handle(
    DESKTOP_IDENTITY_CHANNEL,
    async (event, method: unknown, ...args: unknown[]) => {
      if (
        options.isQuitting() ||
        !options.trustedSender(event) ||
        typeof method !== "string"
      )
        return { ok: false, code: "unauthorized" }
      try {
        return { ok: true, value: await getIdentity().dispatch(method, args) }
      } catch (error) {
        // Only messages this layer wrote reach the renderer, and never a secret.
        const message = redactSecrets(
          error instanceof Error ? error.message : String(error)
        )
        options.log(
          `Desktop identity operation ${method} failed`,
          new Error(message)
        )
        return {
          ok: false,
          code: error instanceof IdentityError ? "refused" : "operation-failed",
          message: error instanceof IdentityError ? message : undefined,
        }
      }
    }
  )

  app.on("before-quit", () => {
    if (idlePollTimer) {
      clearInterval(idlePollTimer)
      idlePollTimer = undefined
    }
    void identity?.close()
  })

  return {
    updateComputerUseCapabilities(snapshot) {
      latestComputerUseCapabilities = snapshot
      identity?.updateComputerUseCapabilities(snapshot)
    },
    getDeviceRelayIdentity: (uid) => getIdentity().getDeviceRelayIdentity(uid),
    signEgressChallenge: (uid, challenge) =>
      getIdentity().signEgressChallenge(uid, challenge),
    signComputerRelayChallenge: (uid, challenge) =>
      getIdentity().signComputerRelayChallenge(uid, challenge),
    handleEgressRevoked: (uid) => {
      getIdentity().handleDeviceRevoked(uid)
    },
  }
}
