import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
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
import {
  type ComputerUseCapabilitiesSnapshot,
  DesktopIdentity,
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
}): {
  updateComputerUseCapabilities: (
    snapshot: ComputerUseCapabilitiesSnapshot | null
  ) => void
} {
  void app.whenReady().then(() => installPasskeySupport(options))
  const runtimeDir = app.isPackaged
    ? join(app.getAppPath(), "desktop/runtime")
    : resolve(dirname(fileURLToPath(import.meta.url)), "../../desktop/runtime")
  const load = createRequire(import.meta.url)
  const nativeModule = (name: string) => load(join(runtimeDir, "src", name))
  let identity: DesktopIdentity | undefined
  let latestComputerUseCapabilities: ComputerUseCapabilitiesSnapshot | null =
    null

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
    identity = new DesktopIdentity({
      vault: new AccountVault(
        join(app.getPath("userData"), "desktop-identity"),
        safeStorage
      ),
      apiBase: resolveDesktopApiBase(
        process.env.DITTO_DESKTOP_API_BASE,
        options.smokeHooks
      ),
      version: app.getVersion(),
      emit,
      createDevices: (deviceOptions) => new DesktopDevices(deviceOptions),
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
    })
    if (latestComputerUseCapabilities) {
      identity.updateComputerUseCapabilities(latestComputerUseCapabilities)
    }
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
    void identity?.close()
  })

  return {
    updateComputerUseCapabilities(snapshot) {
      latestComputerUseCapabilities = snapshot
      identity?.updateComputerUseCapabilities(snapshot)
    },
  }
}
