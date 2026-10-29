import { app, BrowserWindow, ipcMain, safeStorage } from "electron"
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
import { DesktopIdentity, IdentityError } from "./identityService"
import type { TailscaleControl } from "./tailnet"

export const DESKTOP_IDENTITY_CHANNEL = "desktop:identity"
export const DESKTOP_IDENTITY_EVENT = "desktop:identity-event"

export function registerDesktopIdentity(options: {
  trustedSender(event: IpcMainInvokeEvent): boolean
  isQuitting(): boolean
  appWebContents: WeakSet<WebContents>
  log(message: string, error?: unknown): void
  openExternal(url: string): Promise<boolean>
  selectedWorkspace(): string | null
  smokeHooks: boolean
}): void {
  const runtimeDir = app.isPackaged
    ? join(app.getAppPath(), "desktop/runtime")
    : resolve(dirname(fileURLToPath(import.meta.url)), "../../desktop/runtime")
  const load = createRequire(import.meta.url)
  const nativeModule = (name: string) => load(join(runtimeDir, "src", name))
  let identity: DesktopIdentity | undefined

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
      allowLoopbackPeers: options.smokeHooks,
    })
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
}
