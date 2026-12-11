/**
 * Device-only local Instagram (`instagram.com`) session manager for Ditto
 * Desktop (Electron main process, DITTO-3681).
 *
 * Mirrors `desktop/xLocalAuth.ts` while loading `instagram.com` directly inside
 * Ditto Desktop's dedicated Chrome profile (`SystemChromeCdpRuntime`):
 * - Users sign in themselves inside Ditto Desktop's Chrome profile.
 * - Zero credentials or cookies are ever read, exported, stored, or logged
 *   outside the local Chrome profile.
 * - Zero automated account creation.
 * - Configurable safety policy (`writeApprovalMode: "always_ask"` default vs
 *   opt-in `"allow_autonomous"`, optional Touch ID `requireUserPresence`).
 * - Weakening security settings always requires out-of-renderer confirmation
 *   (Touch ID or native OS dialog).
 * - One-tap disconnect, Ditto sign-out, and app quit immediately abort all
 *   in-flight Instagram actions and clear `instagram.com` origin data in the
 *   local Chrome profile.
 */
import {
  app,
  type BrowserWindow,
  dialog,
  ipcMain,
  systemPreferences,
} from "electron"
import type { IpcMainInvokeEvent } from "electron"
import { join } from "node:path"
import type { BrowserRuntime } from "./localBrowser"
import {
  InstagramCdpDriver,
  InstagramCdpError,
  type InstagramSessionProbe,
} from "./instagramCdpDriver"
import {
  DEFAULT_INSTAGRAM_LOCAL_POLICY,
  INSTAGRAM_LOCAL_DIR,
  type InstagramLocalAccountMetadata,
  type InstagramLocalSessionPolicy,
  InstagramLocalStateStore,
  type InstagramWriteApprovalMode,
  normalizeInstagramUsername,
} from "./instagramLocalState"

export const INSTAGRAM_LOCAL_AUTH_CHANNEL = "desktop:instagram-local-auth"

const SIGN_IN_POLL_INTERVAL_MS = 1_000
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000

export type InstagramLocalAuthErrorCode =
  | "unavailable"
  | "cancelled"
  | "timeout"
  | "not_connected"
  | "already_in_progress"
  | "approval_required"
  | "user_presence_unavailable"
  | "user_presence_denied"
  | "stopped"
  | "unauthorized"
  | "failed"

export class InstagramLocalAuthError extends Error {
  constructor(
    readonly code: InstagramLocalAuthErrorCode,
    message?: string
  ) {
    super(message ?? `instagram local auth: ${code}`)
    this.name = "InstagramLocalAuthError"
  }
}

export interface InstagramLocalConnectionStatus {
  readonly connected: boolean
  readonly browserAvailable: boolean
  readonly storageBackend: "local_chrome_profile" | "unavailable"
  readonly pendingAuth: boolean
  readonly userPresenceSupported: boolean
  readonly account: InstagramLocalAccountMetadata | null
  readonly connectedAt: string | null
  readonly policy: InstagramLocalSessionPolicy
}

export interface InstagramLocalDisconnectResult {
  readonly disconnected: true
  readonly clearedBrowserSession: boolean
}

export interface InstagramLocalPolicyPatch {
  readonly requireUserPresence?: boolean
  readonly writeApprovalMode?: InstagramWriteApprovalMode
}

export interface InstagramDriverLike {
  openLoginTab(): Promise<{ targetId: string }>
  openHomeTab(): Promise<{ targetId: string }>
  probeSession(targetId?: string): Promise<InstagramSessionProbe>
  clearOriginSession(): Promise<boolean>
}

export interface InstagramLocalSessionManagerOptions {
  readonly store: InstagramLocalStateStore
  readonly driver: InstagramDriverLike
  readonly hasInstalledBrowser?: () => boolean
  readonly pollIntervalMs?: number
  readonly signInTimeoutMs?: number
  readonly logError?: (message: string, error?: unknown) => void
  readonly now?: () => number
  readonly canPromptUserPresence?: () => boolean
  readonly promptUserPresence?: (reason: string) => Promise<void>
  readonly confirmPolicyDowngrade?: (reason: string) => Promise<void>
  readonly onDisconnectOrStop?: () => void
}

export class InstagramLocalSessionManager {
  private readonly store: InstagramLocalStateStore
  private readonly driver: InstagramDriverLike
  private readonly hasInstalledBrowser: () => boolean
  private readonly pollIntervalMs: number
  private readonly signInTimeoutMs: number
  private readonly logError: (message: string, error?: unknown) => void
  private readonly now: () => number
  private readonly canPromptUserPresence: () => boolean
  private readonly promptUserPresence: (reason: string) => Promise<void>
  private readonly confirmPolicyDowngrade: (reason: string) => Promise<void>
  private readonly onDisconnectOrStop?: () => void

  private pendingSignIn = false
  private cancelPendingSignInFn: (() => void) | null = null
  private sessionGeneration = 0
  private activeAbortController = new AbortController()
  private stopped = false

  constructor(options: InstagramLocalSessionManagerOptions) {
    this.store = options.store
    this.driver = options.driver
    this.hasInstalledBrowser = options.hasInstalledBrowser ?? (() => true)
    this.pollIntervalMs = options.pollIntervalMs ?? SIGN_IN_POLL_INTERVAL_MS
    this.signInTimeoutMs = options.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS
    this.logError = options.logError ?? (() => undefined)
    this.now = options.now ?? (() => Date.now())
    this.canPromptUserPresence = options.canPromptUserPresence ?? (() => false)
    this.promptUserPresence =
      options.promptUserPresence ??
      (async () => {
        throw new InstagramLocalAuthError("user_presence_unavailable")
      })
    this.confirmPolicyDowngrade =
      options.confirmPolicyDowngrade ??
      (async (reason: string) => {
        if (!this.safeCanPromptUserPresence()) {
          throw new InstagramLocalAuthError("user_presence_unavailable")
        }
        await this.promptUserPresence(reason)
      })
    this.onDisconnectOrStop = options.onDisconnectOrStop
  }

  private safeHasInstalledBrowser(): boolean {
    try {
      return this.hasInstalledBrowser()
    } catch {
      return false
    }
  }

  private safeCanPromptUserPresence(): boolean {
    try {
      return this.canPromptUserPresence()
    } catch {
      return false
    }
  }

  private resetActionKillSwitch(reason: string): void {
    this.sessionGeneration += 1
    const previous = this.activeAbortController
    this.activeAbortController = new AbortController()
    previous.abort(new Error(reason))
    try {
      this.onDisconnectOrStop?.()
    } catch {
      // Never let listener errors prevent teardown.
    }
  }

  getAbortSignal(): AbortSignal {
    return this.activeAbortController.signal
  }

  getSessionGeneration(): number {
    return this.sessionGeneration
  }

  isStopped(): boolean {
    return this.stopped
  }

  status(): InstagramLocalConnectionStatus {
    const browserAvailable = this.safeHasInstalledBrowser()
    const storageBackend = browserAvailable
      ? "local_chrome_profile"
      : "unavailable"
    const userPresenceSupported = this.safeCanPromptUserPresence()
    const record = this.store.read()
    if (!record) {
      return {
        connected: false,
        browserAvailable,
        storageBackend,
        pendingAuth: this.pendingSignIn,
        userPresenceSupported,
        account: null,
        connectedAt: null,
        policy: { ...DEFAULT_INSTAGRAM_LOCAL_POLICY },
      }
    }
    return {
      connected: true,
      browserAvailable,
      storageBackend,
      pendingAuth: this.pendingSignIn,
      userPresenceSupported,
      account: { ...record.account },
      connectedAt: record.connectedAt,
      policy: { ...record.policy },
    }
  }

  getSessionPolicy(): InstagramLocalSessionPolicy {
    const record = this.store.read()
    return record ? { ...record.policy } : { ...DEFAULT_INSTAGRAM_LOCAL_POLICY }
  }

  cancelPendingConnect(): boolean {
    if (!this.pendingSignIn) return false
    this.cancelPendingSignInFn?.()
    return true
  }

  /**
   * Opens `instagram.com` in Ditto Desktop's special Chrome profile and waits
   * for the user to sign in themselves (never automates login or signup, never
   * reads or exports cookies).
   */
  async connect(): Promise<InstagramLocalConnectionStatus> {
    if (this.stopped) {
      throw new InstagramLocalAuthError("stopped", "App is shutting down.")
    }
    if (!this.safeHasInstalledBrowser()) {
      throw new InstagramLocalAuthError(
        "unavailable",
        "Google Chrome or a Chromium-based browser is required for Ditto Desktop's local Instagram session."
      )
    }
    if (this.pendingSignIn) {
      throw new InstagramLocalAuthError(
        "already_in_progress",
        "An Instagram sign-in tab is already open in Ditto Desktop Chrome."
      )
    }

    const connectGeneration = this.sessionGeneration
    this.pendingSignIn = true
    let cancelled = false
    let wakeWaiter: (() => void) | null = null
    this.cancelPendingSignInFn = () => {
      cancelled = true
      wakeWaiter?.()
    }

    try {
      let targetId: string
      try {
        const opened = await this.driver.openLoginTab()
        targetId = opened.targetId
      } catch (err) {
        if (err instanceof InstagramCdpError) {
          if (err.code !== "browser_unavailable") {
            this.logError("Instagram sign-in tab failed to open", err)
          }
          throw new InstagramLocalAuthError(
            err.code === "browser_unavailable" ? "unavailable" : "failed",
            err.message
          )
        }
        // Chrome launched but a CDP command failed: this is not a missing
        // browser, so never surface the "install Chrome" message for it.
        this.logError("Instagram sign-in tab failed to open", err)
        throw new InstagramLocalAuthError(
          "failed",
          "Could not open instagram.com in Ditto Desktop's Chrome profile."
        )
      }

      const deadline = this.now() + this.signInTimeoutMs
      let probe: InstagramSessionProbe | null = null
      // Signed in, but the handle is not on this page yet (for example
      // Instagram's "Save your login info" step); keep polling until home.
      let signedInWithoutHandle = false
      let loggedProbeError = false

      while (this.now() < deadline) {
        if (
          cancelled ||
          this.stopped ||
          connectGeneration !== this.sessionGeneration
        ) {
          throw new InstagramLocalAuthError("cancelled")
        }
        try {
          const current = await this.driver.probeSession(targetId)
          if (current.signedIn && !current.onLoginOrChallenge) {
            if (normalizeInstagramUsername(current.username)) {
              probe = current
              break
            }
            signedInWithoutHandle = true
          } else {
            // Signed out again (or back on login/2FA): a timeout is the truth.
            signedInWithoutHandle = false
          }
        } catch (err) {
          if (
            err instanceof InstagramCdpError &&
            err.code === "browser_unavailable"
          ) {
            throw new InstagramLocalAuthError("cancelled")
          }
          // Usually a transient navigation error while the user completes
          // login/2FA. Log the first one so a persistent probe failure (e.g. a
          // broken CDP command) is diagnosable instead of a silent stall.
          if (!loggedProbeError) {
            loggedProbeError = true
            this.logError("Instagram sign-in probe failed; retrying", err)
          }
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            wakeWaiter = null
            resolve()
          }, this.pollIntervalMs)
          wakeWaiter = () => {
            clearTimeout(timer)
            wakeWaiter = null
            resolve()
          }
        })
      }

      if (
        cancelled ||
        this.stopped ||
        connectGeneration !== this.sessionGeneration
      ) {
        throw new InstagramLocalAuthError("cancelled")
      }
      if (!probe && signedInWithoutHandle) {
        throw new InstagramLocalAuthError(
          "failed",
          "Could not determine the signed-in Instagram username."
        )
      }
      if (!probe) {
        throw new InstagramLocalAuthError(
          "timeout",
          "Instagram sign-in timed out. Finish signing in inside Ditto Desktop Chrome and try again."
        )
      }

      const username = normalizeInstagramUsername(probe.username)
      if (!username) {
        throw new InstagramLocalAuthError(
          "failed",
          "Could not determine the signed-in Instagram username."
        )
      }
      const displayName = probe.displayName.trim() || username
      this.store.save({
        connectedAt: new Date(this.now()).toISOString(),
        account: {
          username,
          name: displayName,
          profileUrl: `https://www.instagram.com/${username}/`,
        },
        policy: this.getSessionPolicy(),
      })
      return this.status()
    } finally {
      this.pendingSignIn = false
      this.cancelPendingSignInFn = null
    }
  }

  async openSession(): Promise<boolean> {
    if (this.stopped) {
      throw new InstagramLocalAuthError("stopped")
    }
    if (!this.safeHasInstalledBrowser()) {
      throw new InstagramLocalAuthError("unavailable")
    }
    await this.driver.openHomeTab()
    return true
  }

  async updatePolicy(
    patch: InstagramLocalPolicyPatch
  ): Promise<InstagramLocalConnectionStatus> {
    if (this.stopped) {
      throw new InstagramLocalAuthError("stopped")
    }
    const generation = this.sessionGeneration
    const existing = this.store.read()
    if (!existing) {
      throw new InstagramLocalAuthError("not_connected")
    }

    const nextRequirePresence =
      typeof patch.requireUserPresence === "boolean"
        ? patch.requireUserPresence
        : existing.policy.requireUserPresence
    if (nextRequirePresence && !this.safeCanPromptUserPresence()) {
      throw new InstagramLocalAuthError(
        "user_presence_unavailable",
        "Hardware-backed user presence (Touch ID) is not available on this device."
      )
    }

    const nextApprovalMode: InstagramWriteApprovalMode =
      patch.writeApprovalMode === "allow_autonomous" ||
      patch.writeApprovalMode === "always_ask"
        ? patch.writeApprovalMode
        : existing.policy.writeApprovalMode

    const weakensPresence =
      existing.policy.requireUserPresence && !nextRequirePresence
    const weakensApproval =
      existing.policy.writeApprovalMode === "always_ask" &&
      nextApprovalMode === "allow_autonomous"

    if (weakensPresence || weakensApproval) {
      try {
        await this.confirmPolicyDowngrade(
          "change Instagram session security settings"
        )
      } catch (err) {
        if (err instanceof InstagramLocalAuthError) throw err
        throw new InstagramLocalAuthError("user_presence_denied")
      }
    }

    if (this.stopped || generation !== this.sessionGeneration) {
      throw new InstagramLocalAuthError("cancelled")
    }

    const latest = this.store.read()
    if (!latest) {
      throw new InstagramLocalAuthError("not_connected")
    }

    this.store.save({
      ...latest,
      policy: {
        requireUserPresence: nextRequirePresence,
        writeApprovalMode: nextApprovalMode,
      },
    })
    return this.status()
  }

  /**
   * Main-process-only policy & presence check before any mutating Instagram
   * action runs in Chrome.
   */
  async verifyWriteAuthorization(options: {
    readonly userApproved?: boolean
    readonly presenceReason: string
    readonly skipPresencePrompt?: boolean
  }): Promise<{ readonly signal: AbortSignal; readonly generation: number }> {
    if (this.stopped) {
      throw new InstagramLocalAuthError("stopped")
    }
    const generation = this.sessionGeneration
    const record = this.store.read()
    if (!record) {
      throw new InstagramLocalAuthError(
        "not_connected",
        "Connect your Instagram account in Ditto Desktop first."
      )
    }
    if (
      record.policy.writeApprovalMode === "always_ask" &&
      !options.userApproved
    ) {
      throw new InstagramLocalAuthError(
        "approval_required",
        "Instagram write approval is required before this action can run."
      )
    }
    if (record.policy.requireUserPresence && !options.skipPresencePrompt) {
      if (!this.safeCanPromptUserPresence()) {
        throw new InstagramLocalAuthError("user_presence_unavailable")
      }
      try {
        await this.promptUserPresence(options.presenceReason)
      } catch (err) {
        if (err instanceof InstagramLocalAuthError) throw err
        throw new InstagramLocalAuthError("user_presence_denied")
      }
    }
    if (this.stopped || generation !== this.sessionGeneration) {
      throw new InstagramLocalAuthError("cancelled")
    }
    return { signal: this.activeAbortController.signal, generation }
  }

  /**
   * One-tap disconnect:
   * 1. Immediately aborts every in-flight Instagram action & cancels sign-in.
   * 2. Clears `https://www.instagram.com` origin data inside the local Chrome
   *    profile when Chrome is running.
   * 3. Unconditionally deletes local metadata.
   */
  async disconnect(): Promise<InstagramLocalDisconnectResult> {
    this.resetActionKillSwitch("instagram_disconnected")
    this.cancelPendingConnect()

    let clearedBrowserSession = false
    try {
      clearedBrowserSession = await this.driver.clearOriginSession()
    } catch (error) {
      this.logError("Instagram browser origin cleanup failed", error)
    } finally {
      this.store.clear()
    }

    return {
      disconnected: true,
      clearedBrowserSession,
    }
  }

  clearForSignOut(): Promise<void> {
    this.resetActionKillSwitch("instagram_sign_out")
    this.cancelPendingConnect()
    this.store.clear()
    void this.driver.clearOriginSession().catch(() => undefined)
    return Promise.resolve()
  }

  shutdown(): void {
    this.stopped = true
    this.resetActionKillSwitch("app_quit")
    this.cancelPendingConnect()
  }
}

export type InstagramLocalAuthIpcResult =
  | {
      ok: true
      value:
        | InstagramLocalConnectionStatus
        | InstagramLocalDisconnectResult
        | boolean
    }
  | { ok: false; code: InstagramLocalAuthErrorCode }

export interface RegisterInstagramLocalAuthOptions {
  readonly getBrowserRuntime: () => BrowserRuntime
  readonly trustedSender: (event: IpcMainInvokeEvent) => boolean
  readonly isQuitting: () => boolean
  readonly logError: (message: string, error?: unknown) => void
  readonly getParentWindow?: () => BrowserWindow | null
  readonly onDisconnectOrStop?: () => void
}

export function registerInstagramLocalAuth(
  options: RegisterInstagramLocalAuthOptions
): { manager: InstagramLocalSessionManager; driver: InstagramCdpDriver } {
  const store = new InstagramLocalStateStore(
    join(app.getPath("userData"), INSTAGRAM_LOCAL_DIR)
  )
  const driver = new InstagramCdpDriver({
    getRuntime: options.getBrowserRuntime,
  })

  const canPromptTouchID = (): boolean => {
    if (process.platform !== "darwin") return false
    try {
      return systemPreferences.canPromptTouchID()
    } catch {
      return false
    }
  }

  const promptTouchID = async (reason: string): Promise<void> => {
    if (!canPromptTouchID()) {
      throw new InstagramLocalAuthError("user_presence_unavailable")
    }
    try {
      await systemPreferences.promptTouchID(reason)
    } catch {
      throw new InstagramLocalAuthError("user_presence_denied")
    }
  }

  const confirmPolicyDowngrade = async (reason: string): Promise<void> => {
    if (canPromptTouchID()) {
      await promptTouchID(reason)
      return
    }
    const parent = options.getParentWindow?.() ?? null
    const dialogOpts = {
      type: "warning" as const,
      title: "Confirm Instagram Security Change",
      message: `Confirm request to ${reason}`,
      detail:
        "Allowing autonomous Instagram actions lets agents publish or schedule posts from your local Chrome session without a per-post confirmation prompt.",
      buttons: ["Cancel", "Confirm"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    }
    const result =
      parent && !parent.isDestroyed()
        ? await dialog.showMessageBox(parent, dialogOpts)
        : await dialog.showMessageBox(dialogOpts)
    if (result.response !== 1) {
      throw new InstagramLocalAuthError("user_presence_denied")
    }
  }

  const manager = new InstagramLocalSessionManager({
    store,
    driver,
    hasInstalledBrowser: () => {
      try {
        const discovery = options.getBrowserRuntime().discoverBrowsers() as {
          recommended?: { binaryPath?: string } | null
        }
        return Boolean(discovery?.recommended?.binaryPath)
      } catch {
        return false
      }
    },
    logError: options.logError,
    canPromptUserPresence: canPromptTouchID,
    promptUserPresence: promptTouchID,
    confirmPolicyDowngrade,
    onDisconnectOrStop: options.onDisconnectOrStop,
  })

  ipcMain.handle(
    INSTAGRAM_LOCAL_AUTH_CHANNEL,
    async (
      event,
      operation: unknown,
      payload?: unknown
    ): Promise<InstagramLocalAuthIpcResult> => {
      if (options.isQuitting() || !options.trustedSender(event)) {
        return { ok: false, code: "unauthorized" }
      }
      try {
        switch (operation) {
          case "status":
            return { ok: true, value: manager.status() }
          case "connect":
            return { ok: true, value: await manager.connect() }
          case "cancel":
            return { ok: true, value: manager.cancelPendingConnect() }
          case "open-session":
            return { ok: true, value: await manager.openSession() }
          case "disconnect":
            return { ok: true, value: await manager.disconnect() }
          case "update-policy": {
            const patch =
              payload && typeof payload === "object" && !Array.isArray(payload)
                ? (payload as InstagramLocalPolicyPatch)
                : {}
            return { ok: true, value: await manager.updatePolicy(patch) }
          }
          default:
            return { ok: false, code: "failed" }
        }
      } catch (err) {
        if (err instanceof InstagramLocalAuthError) {
          return { ok: false, code: err.code }
        }
        options.logError("Instagram local auth IPC error", err)
        return { ok: false, code: "failed" }
      }
    }
  )

  return { manager, driver }
}
