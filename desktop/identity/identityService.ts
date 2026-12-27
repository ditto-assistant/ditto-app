import { randomUUID } from "node:crypto"
import { hostname, platform } from "node:os"
import { type AccountVault, isAccountId, redactSecrets } from "./accountVault"
import { DeviceKeyStore, type DevicePublicKeyInfo } from "./deviceKey"
import {
  buildTailnetPairingUrl,
  callTailnetPeer,
  claimTailnetPairing,
  DEFAULT_TAILNET_SERVE_PORT,
  probeTailnetPeer,
  TAILNET_METHODS,
  type TailnetCallContext,
  type TailnetDispatchParams,
  TailnetEndpoint,
  type TailnetGrant,
  type TailnetMethod,
  type TailnetPeer,
  type TailnetUploadRecord,
  type TailscaleControl,
  uploadTailnetFile,
  type WsModule,
} from "./tailnet"

export interface ComputerUseCapabilitiesSnapshot {
  accessibility: boolean
  screenRecording: boolean
  checkedAt?: string
  browserCdp?: boolean
  allowAutonomousLocalSocialWrites?: boolean
  autonomousSocialOrigins?: string[]
}

/** The extracted ditto-desktop DesktopDevices surface this service drives. */
export interface DevicesLike {
  hostId: string | null
  status(): unknown
  start(): unknown
  stop(): unknown
  setPresence?(state: "online" | "idle" | "asleep" | "locked"): unknown
  list(): Promise<unknown>
  pairCode(): Promise<unknown>
  claim(code: unknown): Promise<unknown>
  unpair(peer: unknown): Promise<unknown>
  request(peer: unknown, method: unknown, params: unknown): Promise<unknown>
  updateComputerUseCapabilities?(
    snapshot: ComputerUseCapabilitiesSnapshot | null
  ): void
}

export interface RemoteLike {
  child?: unknown
  status(): unknown
  start(
    provider: unknown,
    options: { key: string; cwd: string; endpoint?: unknown }
  ): unknown
  stop(): unknown
}

export type RunCli = (
  args: string[],
  options: {
    key?: string
    cwd: string
    stateDir: string
    timeoutMs?: number
    onProgress?: (progress: string) => void
  }
) => Promise<string>

export interface EngineMaintenanceLike {
  active?: unknown
  status(): unknown
  update(provider: string): unknown
}

export interface IdentityDeps {
  vault: AccountVault
  deviceKeyStore?: DeviceKeyStore
  getDeviceId?: () => string
  apiBase: string
  version: string
  fetch?: typeof fetch
  emit(event: IdentityEvent): void
  createDevices(options: {
    apiBase: string
    version: string
    getKey(): string
    getHostId(): string | null
    saveHostId(id: string | null): void
    getComputerUseCapabilities?: () => ComputerUseCapabilitiesSnapshot | null
    getDeviceId?(): string
    getPublicKey?(): DevicePublicKeyInfo | null
    signChallenge?(challenge: string): string | Promise<string>
    onRevoked?(): void
    onStatus(status: unknown): void
    maintenance: EngineMaintenanceLike
  }): DevicesLike
  createRemote(
    onStatus: (status: unknown) => void,
    stateDir: string
  ): RemoteLike
  runCli: RunCli
  cliAvailable(): boolean
  maintenance: EngineMaintenanceLike
  binaryFor(provider: string): string | null
  /** The selected local project, revalidated against replacement. */
  selectedWorkspace(): string | null
  homeDir: string
  /** Opens an allowlisted URL in the system browser (approval fallback). */
  openExternal(url: string): Promise<boolean>
  tailscale: TailscaleControl
  /** The `ws` module, loaded outside the ESM main bundle. */
  ws: WsModule
  /** Optional override for max tailnet attachment upload size (tests). */
  maxTailnetUploadBytes?: number
  /** Optional handler invoked when a paired tailnet peer dispatches a task. */
  onRemoteTask?(input: {
    taskId: string
    peerId: string
    prompt: string
    title?: string
    engine: string
    attachments: readonly TailnetUploadRecord[]
    /** Aborted when the peer cancels the task or the service closes. */
    signal: AbortSignal
    /** Reports asynchronous progress or terminal completion back to `tasks.status`. */
    updateStatus(update: {
      status: "running" | "completed" | "failed"
      detail?: string
    }): void
  }):
    | Promise<{
        status?: "queued" | "running" | "completed" | "failed"
        detail?: string
      }>
    | {
        status?: "queued" | "running" | "completed" | "failed"
        detail?: string
      }
  /** Fixture-only: lets fake tailnet peers listen on plain loopback HTTP. */
  allowLoopbackPeers?: boolean
  /**
   * Stops coding sessions Ditto started on this computer. They run with this
   * account's key, so they stop with its other services, like Remote Control.
   */
  stopAccountSessions?(): void
  /** Optional hook invoked only when the active desktop account actually changes. */
  onAccountSwitch?: () => Promise<void> | void
  /**
   * Optional predicate evaluated on cold start (`active === null` -> `uid`).
   * When true, `onAccountSwitch` is skipped so same-account local chat/app
   * sessions survive desktop restarts and updates.
   */
  shouldSkipInitialAccountSwitch?: (incomingUid: string | null) => boolean
  /** Optional hook invoked after an account becomes active (including cold start). */
  onAccountActivated?: (uid: string) => Promise<void> | void
  /** Optional hook invoked after the active account signs out. */
  onAccountSignedOut?: (uid: string) => Promise<void> | void
  /**
   * Optional hook invoked when any account (active or not) is signed out of
   * this computer, after its key and link are removed. Machine-level chat
   * connectors revoke that account's grants here. Not called by `unlink`,
   * which removes only this computer's device link while the person stays
   * signed in to that Ditto account here.
   */
  onAccountForgotten?: (uid: string) => Promise<void> | void
  /** Optional handler invoked when the renderer syncs `desktop_preserve_sessions_on_update`. */
  setSessionPersistenceEnabled?: (
    enabled: boolean,
    activeUid: string | null
  ) => Promise<{ enabled: boolean }> | { enabled: boolean }
  now?: () => number
}

export interface TailnetRemoteTaskRecord {
  taskId: string
  peerId: string
  prompt: string
  title?: string
  engine: string
  status: "queued" | "running" | "completed" | "cancelled" | "failed"
  detail?: string
  attachments: {
    uploadId: string
    bytes: number
    sha256: string
    mimeType: string
  }[]
  createdAt: string
  updatedAt: string
}

export type IdentityEvent =
  | { type: "status"; status: IdentityStatus }
  | { type: "devices"; status: unknown }
  | { type: "remote"; status: unknown }
  | { type: "teleport-progress"; progress: string }

/** Everything the renderer may know. No key, token or device code appears here. */
export interface IdentityStatus {
  account: "none" | "signed-in"
  linked: boolean
  link: {
    userCode: string
    verificationUrl: string
    intervalSeconds: number
    expiresAt: number
  } | null
  deviceNetworkEnabled: boolean
  tailnet: {
    enrolled: boolean
    servePort: number
    peers: { id: string; label: string; pairedAt: string }[]
    grants: { id: string; label: string; pairedAt: string }[]
  }
}

interface PendingLink {
  uid: string
  deviceCode: string | null
  userCode: string
  verificationUrl: string
  intervalSeconds: number
  expires: number
}

const ENDPOINT = /^[A-Za-z0-9_-]{1,100}$/
const UUID_RE =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

export type DesktopPresenceState = "online" | "idle" | "asleep" | "locked"

export class IdentityError extends Error {}

/**
 * The desktop identity and multi-machine layer. Every renderer operation goes
 * through `dispatch`, which accepts only the enumerated operations below and
 * only acts for the account the renderer most recently declared active.
 */
export class DesktopIdentity {
  private active: string | null = null
  private hasActivatedOnce = false
  private pending: PendingLink | null = null
  private devices: DevicesLike | null = null
  private computerUseCapabilities: ComputerUseCapabilitiesSnapshot | null = null
  private remote: RemoteLike | null = null
  private endpoint: TailnetEndpoint | null = null
  private readonly deviceKeys: DeviceKeyStore
  private currentPresence: DesktopPresenceState = "online"
  private readonly remoteTasks = new Map<string, TailnetRemoteTaskRecord>()
  private readonly remoteTaskControllers = new Map<string, AbortController>()
  private readonly remoteTaskPendingPromises = new Set<string>()
  private readonly remoteTaskUploadReleasers = new Map<string, () => void>()
  private readonly remoteTaskDispatchRate = new Map<
    string,
    { count: number; resetAt: number }
  >()
  private closed = false

  constructor(private readonly deps: IdentityDeps) {
    this.deviceKeys = deps.deviceKeyStore ?? new DeviceKeyStore(deps.vault)
  }

  private get fetch(): typeof fetch {
    return this.deps.fetch ?? fetch
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** Enumerated operations. Unknown names and malformed arguments are refused. */
  async dispatch(method: string, args: unknown[]): Promise<unknown> {
    if (this.closed) throw new IdentityError("Ditto is closing.")
    switch (method) {
      case "account.set-active":
        return this.setActiveAccount(args[0] ?? null)
      case "account.status":
        return this.status()
      case "account.sign-out":
        return this.signOut(args[0])
      case "account.unlink":
        return this.unlink()
      case "session-persistence.set-enabled":
        return this.setSessionPersistenceEnabled(args[0])
      case "link.start":
        return this.startLink()
      case "link.poll":
        return this.pollLink()
      case "link.cancel":
        this.pending = null
        return this.status()
      case "link.open-browser":
        return this.openLinkInBrowser()
      case "devices.status":
        return this.devices?.status() ?? { enabled: false, online: false }
      case "devices.start":
        return this.startDevices()
      case "devices.stop":
        return this.stopDevices()
      case "devices.key-status":
        return this.deviceKeyStatus()
      case "devices.enroll-start":
        return this.startDeviceEnrollment()
      case "devices.enroll-status":
        return this.pollDeviceEnrollment(args[0])
      case "devices.list":
        return this.requireDevices().list()
      case "devices.pair-code":
        return this.requireDevices().pairCode()
      case "devices.claim":
        return this.requireDevices().claim(args[0])
      case "devices.unpair":
        return this.requireDevices().unpair(args[0])
      case "devices.request":
        return this.requireDevices().request(args[0], args[1], args[2])
      case "remote.status":
        return {
          ...((this.remote?.status() as object) ?? { running: false }),
          available: this.deps.cliAvailable(),
        }
      case "remote.start":
        return this.startRemote(args[0], args[1])
      case "remote.stop":
        return this.remote?.stop() ?? { running: false }
      case "remote.endpoints":
        return this.remoteEndpoints()
      case "teleport.plan":
        return this.teleportPlan()
      case "teleport.list":
        return this.teleportList()
      case "teleport.push":
        return this.teleportPush(args[0], args[1])
      case "tailnet.status":
        return this.deps.tailscale.status()
      case "tailnet.enroll":
        return this.enrollTailnet(args[0])
      case "tailnet.disenroll":
        return this.disenrollTailnet()
      case "tailnet.pairing-link":
        return this.tailnetPairingLink()
      case "tailnet.pair":
        return this.pairTailnet(args[0])
      case "tailnet.unpair":
        return this.unpairTailnet(args[0])
      case "tailnet.revoke":
        return this.revokeTailnet(args[0])
      case "tailnet.reconnect":
        return this.reconnectTailnet(args[0])
      case "tailnet.request":
        return this.requestTailnet(args[0], args[1], args[2])
      case "tailnet.upload":
        return this.uploadTailnet(args[0], args[1], args[2])
    }
    throw new IdentityError("Unsupported desktop operation.")
  }

  // ---- account scope -----------------------------------------------------

  private requireAccount(): string {
    if (!this.active) throw new IdentityError("Sign in to Ditto first.")
    return this.active
  }

  private requireKey(): string {
    const key = this.deps.vault.readKey(this.requireAccount())
    if (!key)
      throw new IdentityError("Link this computer to your Ditto account first.")
    return key
  }

  async setSessionPersistenceEnabled(
    enabled: unknown
  ): Promise<{ enabled: boolean }> {
    if (typeof enabled !== "boolean") {
      throw new IdentityError("Session persistence flag must be a boolean.")
    }
    if (!this.deps.setSessionPersistenceEnabled) {
      throw new IdentityError("Session persistence is not supported.")
    }
    return this.deps.setSessionPersistenceEnabled(enabled, this.active)
  }

  async setActiveAccount(uid: unknown): Promise<IdentityStatus> {
    if (uid !== null && !isAccountId(uid))
      throw new IdentityError("Invalid Ditto account.")
    if (uid === this.active) return this.status()
    const previousUid = this.active
    const preserveOnColdStart =
      !this.hasActivatedOnce &&
      previousUid === null &&
      uid !== null &&
      this.deps.shouldSkipInitialAccountSwitch?.(uid) === true
    // Everything running belongs to the previous account; stop it before any
    // state of the next account is read. Skip wiping local vaults only on the
    // initial startup activation when the same Ditto account is restoring.
    await this.stopAccountServices()
    if (!preserveOnColdStart) {
      await this.notifyAccountSwitch()
    }
    this.pending = null
    this.active = uid
    this.hasActivatedOnce = true
    try {
      if (uid === null) {
        if (previousUid !== null) {
          await this.deps.onAccountSignedOut?.(previousUid)
        }
      } else {
        await this.deps.onAccountActivated?.(uid)
      }
    } catch (error) {
      this.active = null
      this.hasActivatedOnce = true
      throw error
    }
    if (uid && this.deps.vault.hasKey(uid)) {
      const settings = this.deps.vault.readSettings(uid)
      if (settings.deviceNetworkEnabled) this.ensureDevices().start()
      if (settings.tailnet?.enrolled)
        await this.restoreTailnet(uid).catch(() => {
          /* Reported through tailnet.status; enrollment stays recorded. */
        })
    }
    return this.publish()
  }

  status(): IdentityStatus {
    const uid = this.active
    const settings = uid ? this.deps.vault.readSettings(uid) : {}
    return {
      account: uid ? "signed-in" : "none",
      linked: uid ? this.deps.vault.hasKey(uid) : false,
      link:
        this.pending && this.pending.uid === uid && this.pending.deviceCode
          ? {
              userCode: this.pending.userCode,
              verificationUrl: this.pending.verificationUrl,
              intervalSeconds: this.pending.intervalSeconds,
              expiresAt: this.pending.expires,
            }
          : null,
      deviceNetworkEnabled: settings.deviceNetworkEnabled === true,
      tailnet: {
        enrolled: settings.tailnet?.enrolled === true,
        servePort: settings.tailnet?.servePort ?? DEFAULT_TAILNET_SERVE_PORT,
        peers: uid
          ? this.readPeers(uid).map(({ id, label, pairedAt }) => ({
              id,
              label,
              pairedAt,
            }))
          : [],
        grants: uid
          ? this.readGrants(uid).map(({ id, label, pairedAt }) => ({
              id,
              label,
              pairedAt,
            }))
          : [],
      },
    }
  }

  private publish(): IdentityStatus {
    const status = this.status()
    this.deps.emit({ type: "status", status })
    return status
  }

  /**
   * Removes this computer's link for one account: stops what runs under it and
   * deletes its encrypted key, pairings and settings. Signing out an account that
   * is not active never touches the active account.
   */
  async signOut(uid: unknown): Promise<IdentityStatus> {
    if (!isAccountId(uid)) throw new IdentityError("Invalid Ditto account.")
    if (this.pending?.uid === uid) this.pending = null
    if (uid === this.active) {
      const tailnet = this.deps.vault.readSettings(uid).tailnet
      await this.stopAccountServices()
      await this.notifyAccountSwitch()
      try {
        await this.deps.onAccountSignedOut?.(uid)
      } catch {
        // The hook handles its own logging; sign-out must continue if it fails.
      }
      if (tailnet?.enrolled)
        await this.deps.tailscale.serveOff(tailnet.servePort).catch(() => {})
      this.active = null
    }
    await this.deviceKeys.wipeKeyAsync(uid)
    this.deps.vault.clear(uid)
    try {
      await this.deps.onAccountForgotten?.(uid)
    } catch {
      // The hook handles its own logging; sign-out must complete.
    }
    return this.publish()
  }

  /** Unlinks this computer from the active account; the person stays signed in. */
  async unlink(): Promise<IdentityStatus> {
    const uid = this.requireAccount()
    const tailnet = this.deps.vault.readSettings(uid).tailnet
    this.pending = null
    await this.stopAccountServices()
    if (tailnet?.enrolled)
      await this.deps.tailscale.serveOff(tailnet.servePort).catch(() => {})
    await this.deviceKeys.wipeKeyAsync(uid)
    this.deps.vault.clear(uid)
    return this.publish()
  }

  private async notifyAccountSwitch(): Promise<void> {
    await this.deps.onAccountSwitch?.()
  }

  private async stopAccountServices(): Promise<void> {
    this.abortTasksForPeer()
    this.devices?.stop()
    this.devices = null
    this.remote?.stop()
    this.remote = null
    try {
      this.deps.stopAccountSessions?.()
    } catch {
      // Stopping must not block sign-out or an account switch.
    }
    await this.endpoint?.close()
    this.endpoint = null
    this.remoteTasks.clear()
    this.remoteTaskControllers.clear()
    this.remoteTaskPendingPromises.clear()
    this.remoteTaskUploadReleasers.clear()
    this.remoteTaskDispatchRate.clear()
  }

  async close(): Promise<void> {
    this.closed = true
    this.pending = null
    await this.stopAccountServices()
  }

  // ---- device-code link ---------------------------------------------------

  private async postDitto(
    route: string,
    body: unknown
  ): Promise<{ status: number; data: Record<string, unknown> }> {
    const response = await this.fetch(new URL(route, this.deps.apiBase), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Platform": "desktop" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    })
    let data: Record<string, unknown> = {}
    try {
      data = (await response.json()) as Record<string, unknown>
    } catch {
      /* Treated as an empty, failed response below. */
    }
    return { status: response.status, data: data ?? {} }
  }

  async startLink(): Promise<IdentityStatus> {
    const uid = this.requireAccount()
    const link: PendingLink = {
      uid,
      deviceCode: null,
      userCode: "",
      verificationUrl: "",
      intervalSeconds: 5,
      expires: 0,
    }
    this.pending = link
    const { status, data } = await this.postDitto("/api/v2/mcp/device-code", {
      client: "ditto-desktop",
      client_version: this.deps.version,
      intent: "login",
      hostname: hostname()
        .replace(/\.local$/, "")
        .slice(0, 128),
    })
    if (this.pending !== link)
      throw new IdentityError("Linking was cancelled. Try again.")
    if (
      status >= 400 ||
      typeof data.device_code !== "string" ||
      typeof data.user_code !== "string" ||
      typeof data.verification_url !== "string"
    )
      throw new IdentityError(`Linking could not start (HTTP ${status}).`)
    if (!String(data.verification_url).startsWith("https://"))
      throw new IdentityError("Ditto returned an invalid approval page.")
    Object.assign(link, {
      deviceCode: data.device_code,
      userCode: data.user_code,
      verificationUrl: data.verification_url,
      intervalSeconds: Math.max(5, Number(data.interval) || 5),
      expires: this.now() + (Number(data.expires_in) || 600) * 1000,
    })
    return this.publish()
  }

  private async openLinkInBrowser(): Promise<boolean> {
    const link = this.pending
    if (!link?.deviceCode || link.uid !== this.active) return false
    // The approval in a browser may happen under a different Ditto login; the
    // in-app approval (the renderer calls device-verify as itself) is preferred.
    return this.deps.openExternal(link.verificationUrl)
  }

  async pollLink(): Promise<{
    kind: "linked" | "pending" | "slow-down" | "expired" | "denied"
  }> {
    const link = this.pending
    if (!link?.deviceCode || link.uid !== this.active)
      return { kind: "expired" }
    if (this.now() > link.expires) {
      // An expired approval must stop showing and stop opening its URL.
      this.pending = null
      this.publish()
      return { kind: "expired" }
    }
    const { data } = await this.postDitto("/api/v2/mcp/device-token", {
      device_code: link.deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    })
    // Sign-out, cancel or an account switch while the request was in flight
    // discards its result: a key minted for one account never lands in another.
    if (this.pending !== link || link.uid !== this.active)
      return { kind: "expired" }
    if (
      typeof data.access_token === "string" &&
      data.access_token.startsWith("ditto_mcp_")
    ) {
      this.deps.vault.saveKey(link.uid, data.access_token, this.deps.apiBase)
      this.pending = null
      this.publish()
      return { kind: "linked" }
    }
    if (data.error === "authorization_pending") return { kind: "pending" }
    if (data.error === "slow_down") {
      link.intervalSeconds += 5
      return { kind: "slow-down" }
    }
    if (data.error === "expired_token" || data.error === "access_denied") {
      this.pending = null
      this.publish()
      return { kind: data.error === "expired_token" ? "expired" : "denied" }
    }
    throw new IdentityError("Linking failed. Try again.")
  }

  // ---- Ditto device network ------------------------------------------------

  updateComputerUseCapabilities(
    snapshot: ComputerUseCapabilitiesSnapshot | null
  ): void {
    this.computerUseCapabilities = snapshot
    this.devices?.updateComputerUseCapabilities?.(snapshot)
  }

  setPresence(state: DesktopPresenceState): void {
    this.currentPresence = state
    this.devices?.setPresence?.(state)
  }

  /** Signs a desktop_egress challenge for uid if this machine has an enrolled device key. */
  async signEgressChallenge(
    uid: string,
    challenge: string
  ): Promise<string | null> {
    if (!isAccountId(uid)) return null
    if (!this.deviceKeys.getKeyInfo(uid)) return null
    try {
      return await this.deviceKeys.signChallengeAsync(uid, challenge)
    } catch {
      return null
    }
  }

  /** Signs a desktop_computer relay challenge for uid if this machine has an enrolled device key. */
  async signComputerRelayChallenge(
    uid: string,
    challenge: string
  ): Promise<string | null> {
    if (!isAccountId(uid)) return null
    if (!challenge.includes("\npurpose:desktop_computer\n")) return null
    if (!this.deviceKeys.getKeyInfo(uid)) return null
    try {
      return await this.deviceKeys.signChallengeAsync(uid, challenge)
    } catch {
      return null
    }
  }

  /** Returns the enrolled device identity metadata for uid (no private key material). */
  getDeviceRelayIdentity(uid: string): {
    hasKey: boolean
    deviceId: string
    hostId: string | null
    keyAlg: "ed25519" | "p256" | null
    publicKey: string | null
  } {
    const deviceId = this.deps.getDeviceId?.() ?? ""
    if (!isAccountId(uid)) {
      return {
        hasKey: false,
        deviceId,
        hostId: null,
        keyAlg: null,
        publicKey: null,
      }
    }
    const keyInfo = this.deviceKeys.getKeyInfo(uid)
    const settings = this.deps.vault.readSettings(uid)
    return {
      hasKey: Boolean(keyInfo),
      deviceId,
      hostId: settings.hostId ?? null,
      keyAlg: keyInfo?.keyAlg ?? null,
      publicKey: keyInfo?.publicKey ?? null,
    }
  }

  /** Wipes the local device keypair and disables auto-reconnect after server revocation. */
  handleDeviceRevoked(uid: string): void {
    if (!isAccountId(uid)) return
    void this.deviceKeys.wipeKeyAsync(uid)
    try {
      const settings = this.deps.vault.readSettings(uid)
      if (settings.hostId != null || settings.deviceNetworkEnabled) {
        this.deps.vault.updateSettings(uid, {
          hostId: null,
          deviceNetworkEnabled: false,
        })
      }
    } catch {
      /* Ignore vault update errors during teardown. */
    }
    if (this.active === uid) {
      this.publish()
    }
  }

  private deviceKeyStatus(): {
    hasKey: boolean
    deviceId: string
    hostId: string | null
    keyAlg: "ed25519" | "p256" | null
    fingerprint: string | null
    storage: "secure_enclave" | "keychain" | null
  } {
    const uid = this.active
    const deviceId = this.deps.getDeviceId?.() ?? ""
    if (!uid) {
      return {
        hasKey: false,
        deviceId,
        hostId: null,
        keyAlg: null,
        fingerprint: null,
        storage: null,
      }
    }
    const info = this.deviceKeys.getKeyInfo(uid)
    const hostId = this.deps.vault.readSettings(uid).hostId ?? null
    return {
      hasKey: Boolean(info),
      deviceId,
      hostId,
      keyAlg: info?.keyAlg ?? null,
      fingerprint: info?.fingerprint ?? null,
      storage: info?.storage ?? null,
    }
  }

  private async startDeviceEnrollment(): Promise<unknown> {
    const uid = this.requireAccount()
    const key = this.requireKey()
    const keyInfo = await this.deviceKeys.ensureKeyAsync(uid)
    const deviceId = this.deps.getDeviceId?.() ?? ""
    const name = hostname()
      .replace(/\.local$/, "")
      .slice(0, 120)
    const response = await this.fetch(
      new URL("/api/v5/hosts/enrollments", this.deps.apiBase),
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "X-Platform": "desktop",
        },
        body: JSON.stringify({
          publicKey: keyInfo.publicKey,
          keyAlg: keyInfo.keyAlg,
          ...(deviceId ? { deviceId } : {}),
          name: name || (platform() === "darwin" ? "Mac" : "Computer"),
          platform: platform(),
          version: this.deps.version,
        }),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      }
    )
    const data = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >
    if (response.status === 409 && data.code === "key_revoked") {
      // Wipe the revoked keypair and clear saved host state so a fresh attempt
      // mints a clean keypair and cannot reconnect with the stale hostId.
      this.handleDeviceRevoked(uid)
      throw new IdentityError(
        "This computer's previous key was revoked. Try enrolling again to create a new key."
      )
    }
    if (!response.ok) {
      throw new IdentityError(
        typeof data.message === "string" && data.message
          ? redactSecrets(data.message)
          : `Device enrollment could not start (HTTP ${response.status}).`
      )
    }
    const host = data.host as { id?: unknown } | undefined
    if (
      data.status === "already_enrolled" &&
      typeof host?.id === "string" &&
      UUID_RE.test(host.id)
    ) {
      this.deps.vault.updateSettings(uid, { hostId: host.id })
    }
    return data
  }

  private async pollDeviceEnrollment(enrollmentId: unknown): Promise<unknown> {
    const uid = this.requireAccount()
    const key = this.requireKey()
    if (typeof enrollmentId !== "string" || !UUID_RE.test(enrollmentId)) {
      throw new IdentityError("Invalid enrollment request.")
    }
    const response = await this.fetch(
      new URL(
        `/api/v5/hosts/enrollments/${encodeURIComponent(enrollmentId)}/status`,
        this.deps.apiBase
      ),
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${key}`,
          "X-Platform": "desktop",
        },
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      }
    )
    const data = (await response.json().catch(() => null)) as {
      enrollment?: { status?: string; host?: { id?: string } }
    } | null
    if (!response.ok || !data?.enrollment) {
      throw new IdentityError(
        `Could not check enrollment status (HTTP ${response.status}).`
      )
    }
    const hostId = data.enrollment?.host?.id
    if (
      data.enrollment?.status === "approved" &&
      typeof hostId === "string" &&
      UUID_RE.test(hostId)
    ) {
      this.deps.vault.updateSettings(uid, { hostId })
      if (
        this.active === uid &&
        this.deps.vault.readSettings(uid).deviceNetworkEnabled
      ) {
        this.devices?.stop()
        this.devices = null
        this.ensureDevices().start()
      }
    }
    return data
  }

  private ensureDevices(): DevicesLike {
    if (this.devices) return this.devices
    const uid = this.requireAccount()
    this.devices = this.deps.createDevices({
      apiBase: this.deps.apiBase,
      version: this.deps.version,
      maintenance: this.deps.maintenance,
      // Bound to the account it was created for, never "whoever is active now".
      getKey: () => {
        const key = this.active === uid ? this.deps.vault.readKey(uid) : null
        if (!key) throw new IdentityError("Link this computer to Ditto first.")
        return key
      },
      getHostId: () => this.deps.vault.readSettings(uid).hostId ?? null,
      saveHostId: (id) => {
        if (this.active === uid)
          this.deps.vault.updateSettings(uid, { hostId: id })
      },
      getComputerUseCapabilities: () => this.computerUseCapabilities,
      getDeviceId: () => this.deps.getDeviceId?.() ?? "",
      getPublicKey: () =>
        this.active === uid ? this.deviceKeys.getKeyInfo(uid) : null,
      signChallenge: async (challenge) => {
        if (this.active !== uid)
          throw new IdentityError("Account changed during host authentication.")
        return this.deviceKeys.signChallengeAsync(uid, challenge)
      },
      onRevoked: () => this.handleDeviceRevoked(uid),
      onStatus: (status) => this.deps.emit({ type: "devices", status }),
    })
    this.devices.setPresence?.(this.currentPresence)
    return this.devices
  }

  private requireDevices(): DevicesLike {
    this.requireKey()
    return this.ensureDevices()
  }

  private startDevices(): unknown {
    const uid = this.requireAccount()
    this.requireKey()
    const status = this.ensureDevices().start()
    this.deps.vault.updateSettings(uid, { deviceNetworkEnabled: true })
    this.publish()
    return status
  }

  private stopDevices(): unknown {
    const uid = this.requireAccount()
    this.deps.vault.updateSettings(uid, { deviceNetworkEnabled: false })
    const status = this.devices?.stop() ?? { enabled: false, online: false }
    this.publish()
    return status
  }

  // ---- Remote Control and Teleport ----------------------------------------

  private cliState(): string {
    return this.deps.vault.privateDir(this.requireAccount(), "cli")
  }

  private requireWorkspace(action: string): string {
    const workspace = this.deps.selectedWorkspace()
    if (!workspace)
      throw new IdentityError(`Choose a project folder before ${action}.`)
    return workspace
  }

  private startRemote(provider: unknown, endpoint: unknown): unknown {
    if (this.deps.maintenance.active)
      throw new IdentityError(
        "Wait for the coding engine update to finish first."
      )
    if (!["codex", "claude", "grok"].includes(provider as string))
      throw new IdentityError("Choose Codex, Claude Code, or Grok.")
    if (
      endpoint !== undefined &&
      (typeof endpoint !== "string" || !ENDPOINT.test(endpoint))
    )
      throw new IdentityError("Choose a Ditto endpoint.")
    const key = this.requireKey()
    const cwd = this.requireWorkspace("starting Remote Control")
    if (!this.deps.binaryFor(provider as string))
      throw new IdentityError("That coding engine is not installed here.")
    this.remote ??= this.deps.createRemote(
      (status) => this.deps.emit({ type: "remote", status }),
      this.cliState()
    )
    return this.remote.start(provider, { key, cwd, endpoint })
  }

  private async remoteEndpoints(): Promise<unknown[]> {
    const output = await this.deps.runCli(
      ["endpoints", "list", "--output", "json"],
      {
        key: this.requireKey(),
        cwd: this.deps.homeDir,
        stateDir: this.cliState(),
      }
    )
    const data = JSON.parse(output)
    return Array.isArray(data) ? data : (data.endpoints ?? [])
  }

  private async teleportPlan(): Promise<unknown> {
    const workspace = this.requireWorkspace("planning Teleport")
    return JSON.parse(
      await this.deps.runCli(["teleport", "plan", workspace, "--json"], {
        cwd: workspace,
        stateDir: this.cliState(),
      })
    )
  }

  private async teleportList(): Promise<unknown> {
    return JSON.parse(
      await this.deps.runCli(["teleport", "list", "--json"], {
        key: this.requireKey(),
        cwd: this.deps.homeDir,
        stateDir: this.cliState(),
      })
    )
  }

  private async teleportPush(
    launchCloud: unknown,
    endpoint: unknown
  ): Promise<unknown> {
    if (typeof launchCloud !== "boolean")
      throw new IdentityError("Choose where to Teleport.")
    if (
      endpoint !== undefined &&
      (typeof endpoint !== "string" || !ENDPOINT.test(endpoint))
    )
      throw new IdentityError("Choose a Ditto endpoint.")
    const key = this.requireKey()
    const workspace = this.requireWorkspace("using Teleport")
    const args = launchCloud
      ? [
          "teleport",
          workspace,
          "--cloud",
          "--json",
          ...(endpoint ? ["--endpoint", endpoint] : []),
        ]
      : ["teleport", "push", workspace, "--json"]
    return JSON.parse(
      await this.deps.runCli(args, {
        key,
        cwd: workspace,
        stateDir: this.cliState(),
        timeoutMs: 20 * 60 * 1000,
        onProgress: (progress) =>
          this.deps.emit({
            type: "teleport-progress",
            progress: redactSecrets(progress),
          }),
      })
    )
  }

  // ---- Tailnet (t3connect) -------------------------------------------------

  private readPeers(uid: string): TailnetPeer[] {
    try {
      const value = JSON.parse(
        this.deps.vault.readSecret(uid, "tailnet-peers") ?? "[]"
      )
      return Array.isArray(value) ? value : []
    } catch {
      return []
    }
  }

  private writePeers(uid: string, peers: TailnetPeer[]): void {
    this.deps.vault.writeSecret(uid, "tailnet-peers", JSON.stringify(peers))
  }

  private readGrants(uid: string): TailnetGrant[] {
    try {
      const value = JSON.parse(
        this.deps.vault.readSecret(uid, "tailnet-grants") ?? "[]"
      )
      return Array.isArray(value) ? value : []
    } catch {
      return []
    }
  }

  private async listenTailnet(uid: string): Promise<number> {
    if (!this.endpoint) {
      this.endpoint = new TailnetEndpoint({
        ws: this.deps.ws,
        name: hostname().replace(/\.local$/, ""),
        version: this.deps.version,
        uploadsDir: this.deps.vault.privateDir(uid, "tailnet-uploads"),
        maxUploadBytes: this.deps.maxTailnetUploadBytes,
        now: this.deps.now,
        grants: () => (this.active === uid ? this.readGrants(uid) : []),
        saveGrants: (grants) => {
          if (this.active === uid)
            this.deps.vault.writeSecret(
              uid,
              "tailnet-grants",
              JSON.stringify(grants)
            )
        },
        handlers: {
          call: async (method, params, context) => {
            if (method === "desktop.status")
              return {
                name: "Ditto",
                version: this.deps.version,
                capabilities: [
                  "engine-maintenance",
                  ...(this.deps.onRemoteTask ? ["remote-tasks"] : []),
                  "chunked-uploads",
                ],
              }
            if (method === "engines.status")
              return this.deps.maintenance.status()
            if (method === "tasks.dispatch")
              return this.handleTailnetTaskDispatch(
                params as TailnetDispatchParams,
                context
              )
            if (method === "tasks.status")
              return this.handleTailnetTaskStatus(
                params as { taskId: string },
                context
              )
            if (method === "tasks.cancel")
              return this.handleTailnetTaskCancel(
                params as { taskId: string },
                context
              )
            throw new IdentityError(
              "Engine updates over the tailnet need approval on this computer."
            )
          },
        },
      })
    }
    return this.endpoint.listen()
  }

  private isTerminalTaskStatus(
    status: TailnetRemoteTaskRecord["status"]
  ): boolean {
    return (
      status === "completed" || status === "failed" || status === "cancelled"
    )
  }

  private toPublicTask(
    task: TailnetRemoteTaskRecord
  ): Omit<TailnetRemoteTaskRecord, "peerId"> {
    const { peerId: _peerId, prompt, detail, ...rest } = task
    // Bound echoed prompt and detail sizes so WS responses always stay well under MAX_FRAME.
    return {
      ...rest,
      prompt: prompt.length > 512 ? `${prompt.slice(0, 512)}…` : prompt,
      ...(detail !== undefined
        ? { detail: detail.length > 512 ? `${detail.slice(0, 512)}…` : detail }
        : {}),
    }
  }

  private evictOldestRemoteTask(): void {
    // Prefer evicting a completed/failed/cancelled record before aborting live work.
    for (const [id, record] of this.remoteTasks) {
      if (this.isTerminalTaskStatus(record.status)) {
        this.remoteTaskControllers.delete(id)
        this.releaseTaskUploads(id)
        this.remoteTasks.delete(id)
        return
      }
    }
    const oldestKey = this.remoteTasks.keys().next().value
    if (oldestKey) {
      this.remoteTaskControllers.get(oldestKey)?.abort()
      this.remoteTaskControllers.delete(oldestKey)
      if (!this.remoteTaskPendingPromises.has(oldestKey)) {
        this.releaseTaskUploads(oldestKey)
      }
      this.remoteTasks.delete(oldestKey)
    }
  }

  private releaseTaskUploads(taskId: string): void {
    const releaser = this.remoteTaskUploadReleasers.get(taskId)
    if (releaser) {
      this.remoteTaskUploadReleasers.delete(taskId)
      releaser()
    }
  }

  private handleTailnetTaskDispatch(
    params: TailnetDispatchParams,
    context?: TailnetCallContext
  ): Omit<TailnetRemoteTaskRecord, "peerId"> {
    if (!context?.peerId) throw new IdentityError("Unauthorized tailnet peer.")
    if (!this.deps.onRemoteTask) {
      throw new IdentityError(
        "Remote task dispatch is not enabled on this computer."
      )
    }
    const nowMs = this.now()
    for (const [peerKey, entry] of this.remoteTaskDispatchRate) {
      if (entry.resetAt <= nowMs) this.remoteTaskDispatchRate.delete(peerKey)
    }
    const rate = this.remoteTaskDispatchRate.get(context.peerId)
    if (rate && rate.count >= 30 && rate.resetAt > nowMs) {
      throw new IdentityError(
        "Too many remote tasks dispatched. Try again shortly."
      )
    }
    if (!rate || rate.resetAt <= nowMs) {
      this.remoteTaskDispatchRate.set(context.peerId, {
        count: 1,
        resetAt: nowMs + 60_000,
      })
    } else {
      rate.count += 1
    }

    const resolvedUploads: TailnetUploadRecord[] = []
    for (const uploadId of params.uploadIds ?? []) {
      const record = context.resolveUpload(uploadId)
      if (!record)
        throw new IdentityError(
          `Attachment ${uploadId} was not found for this peer.`
        )
      resolvedUploads.push(record)
    }
    const nowIso = new Date(this.now()).toISOString()
    const taskId = randomUUID()
    const engine = params.engine ?? "local"
    const controller = new AbortController()
    const task: TailnetRemoteTaskRecord = {
      taskId,
      peerId: context.peerId,
      prompt: params.prompt,
      ...(params.title ? { title: params.title } : {}),
      engine,
      status: "queued",
      attachments: resolvedUploads.map(
        ({ uploadId, bytes, sha256, mimeType }) => ({
          uploadId,
          bytes,
          sha256,
          mimeType,
        })
      ),
      createdAt: nowIso,
      updatedAt: nowIso,
    }
    if (this.remoteTasks.size >= 128) {
      this.evictOldestRemoteTask()
    }
    this.remoteTasks.set(taskId, task)
    this.remoteTaskControllers.set(taskId, controller)
    if (resolvedUploads.length > 0) {
      const uniqueIds = Array.from(
        new Set(resolvedUploads.map((u) => u.uploadId))
      )
      for (const id of uniqueIds) {
        context.leaseUpload(id)
      }
      this.remoteTaskUploadReleasers.set(taskId, () => {
        for (const id of uniqueIds) {
          context.releaseUpload(id)
        }
      })
    }

    const applyUpdate = (update: {
      status?: "queued" | "running" | "completed" | "failed"
      detail?: string
    }) => {
      const current = this.remoteTasks.get(taskId)
      // Terminal statuses are sticky: ignore late updates/outcomes after completion or cancel.
      if (!current || this.isTerminalTaskStatus(current.status)) return
      if (update.status) current.status = update.status
      if (update.detail !== undefined) current.detail = update.detail
      current.updatedAt = new Date(this.now()).toISOString()
      if (this.isTerminalTaskStatus(current.status)) {
        this.remoteTaskControllers.delete(taskId)
        if (!this.remoteTaskPendingPromises.has(taskId)) {
          this.releaseTaskUploads(taskId)
        }
      }
    }

    // Invoke the handler without blocking the WS RPC response on long-running
    // promises: synchronous returns apply immediately, while async handlers
    // run detached so the caller immediately receives `taskId` for polling and
    // cancellation without tripping the 30s RPC timeout.
    try {
      const outcome = this.deps.onRemoteTask({
        taskId,
        peerId: context.peerId,
        prompt: params.prompt,
        title: params.title,
        engine,
        attachments: resolvedUploads,
        signal: controller.signal,
        updateStatus: applyUpdate,
      })
      if (
        outcome &&
        typeof (outcome as PromiseLike<unknown>).then === "function"
      ) {
        this.remoteTaskPendingPromises.add(taskId)
        if (
          !this.isTerminalTaskStatus(task.status) &&
          task.status === "queued"
        ) {
          task.status = "running"
          task.updatedAt = new Date(this.now()).toISOString()
        }
        void Promise.resolve(outcome)
          .then(
            (resolved) => {
              if (resolved) applyUpdate(resolved)
            },
            (error) => {
              applyUpdate({
                status: "failed",
                detail:
                  error instanceof Error
                    ? error.message.slice(0, 200)
                    : "Task failed.",
              })
            }
          )
          .finally(() => {
            this.remoteTaskPendingPromises.delete(taskId)
            const latest = this.remoteTasks.get(taskId)
            if (!latest || this.isTerminalTaskStatus(latest.status)) {
              this.releaseTaskUploads(taskId)
            }
          })
      } else if (outcome) {
        applyUpdate(
          outcome as {
            status?: "queued" | "running" | "completed" | "failed"
            detail?: string
          }
        )
      }
    } catch (error) {
      applyUpdate({
        status: "failed",
        detail:
          error instanceof Error ? error.message.slice(0, 200) : "Task failed.",
      })
      throw error
    }
    return this.toPublicTask(task)
  }

  private handleTailnetTaskStatus(
    params: { taskId: string },
    context?: TailnetCallContext
  ): Omit<TailnetRemoteTaskRecord, "peerId"> {
    const task = this.remoteTasks.get(params.taskId)
    if (!task || !context?.peerId || task.peerId !== context.peerId) {
      throw new IdentityError("Task not found.")
    }
    return this.toPublicTask(task)
  }

  private handleTailnetTaskCancel(
    params: { taskId: string },
    context?: TailnetCallContext
  ): Omit<TailnetRemoteTaskRecord, "peerId"> {
    const task = this.remoteTasks.get(params.taskId)
    if (!task || !context?.peerId || task.peerId !== context.peerId) {
      throw new IdentityError("Task not found.")
    }
    if (!this.isTerminalTaskStatus(task.status)) {
      task.status = "cancelled"
      task.updatedAt = new Date(this.now()).toISOString()
      const controller = this.remoteTaskControllers.get(params.taskId)
      this.remoteTaskControllers.delete(params.taskId)
      controller?.abort()
      // Keep attachments alive until an async handler promise settles;
      // synchronous handlers release immediately.
      if (!this.remoteTaskPendingPromises.has(params.taskId)) {
        this.releaseTaskUploads(params.taskId)
      }
    }
    return this.toPublicTask(task)
  }

  private async restoreTailnet(uid: string): Promise<void> {
    const servePort =
      this.deps.vault.readSettings(uid).tailnet?.servePort ??
      DEFAULT_TAILNET_SERVE_PORT
    const port = await this.listenTailnet(uid)
    // The loopback port changes per launch; repoint the enrolled serve at it.
    await this.deps.tailscale.serve(port, servePort)
  }

  private async enrollTailnet(consent: unknown): Promise<IdentityStatus> {
    // Publishing this computer on the tailnet is a deliberate act; the renderer
    // must pass the literal confirmation the person gave.
    if (consent !== "publish-this-computer-on-my-tailnet")
      throw new IdentityError(
        "Confirm before sharing this computer on your tailnet."
      )
    const uid = this.requireAccount()
    this.requireKey()
    const network = await this.deps.tailscale.status()
    if (!network.magicDnsName)
      throw new IdentityError("Sign in to Tailscale on this computer first.")
    const servePort = DEFAULT_TAILNET_SERVE_PORT
    // A re-enrollment reuses the endpoint already serving; only an endpoint
    // this call opened is closed when publishing fails.
    const opened = !this.endpoint
    const port = await this.listenTailnet(uid)
    try {
      await this.deps.tailscale.serve(port, servePort)
    } catch (error) {
      if (opened) {
        await this.endpoint?.close()
        this.endpoint = null
      }
      throw error
    }
    this.deps.vault.updateSettings(uid, {
      tailnet: { enrolled: true, servePort },
    })
    return this.publish()
  }

  private abortTasksForPeer(peerId?: string): void {
    for (const [taskId, task] of this.remoteTasks) {
      if (peerId && task.peerId !== peerId) continue
      if (task.status === "queued" || task.status === "running") {
        task.status = "cancelled"
        task.updatedAt = new Date(this.now()).toISOString()
      }
      const controller = this.remoteTaskControllers.get(taskId)
      this.remoteTaskControllers.delete(taskId)
      controller?.abort()
      if (!this.remoteTaskPendingPromises.has(taskId)) {
        this.releaseTaskUploads(taskId)
      }
    }
  }

  private async disenrollTailnet(): Promise<IdentityStatus> {
    const uid = this.requireAccount()
    const tailnet = this.deps.vault.readSettings(uid).tailnet
    this.abortTasksForPeer()
    await this.endpoint?.close()
    this.endpoint = null
    if (tailnet?.enrolled) await this.deps.tailscale.serveOff(tailnet.servePort)
    // Leaving the tailnet revokes every peer that could call this computer.
    this.deps.vault.writeSecret(uid, "tailnet-grants", null)
    this.deps.vault.updateSettings(uid, {
      tailnet: {
        enrolled: false,
        servePort: tailnet?.servePort ?? DEFAULT_TAILNET_SERVE_PORT,
      },
    })
    return this.publish()
  }

  /**
   * The pairing link is the one place a secret is shown: the person copies it
   * to their other computer. It carries a ten-minute, single-use code, not a
   * reusable token, and nothing is logged.
   */
  private async tailnetPairingLink(): Promise<{
    pairingUrl: string
    expiresInSeconds: number
  }> {
    const uid = this.requireAccount()
    if (!this.deps.vault.readSettings(uid).tailnet?.enrolled || !this.endpoint)
      throw new IdentityError("Share this computer on your tailnet first.")
    const network = await this.deps.tailscale.status()
    if (!network.magicDnsName)
      throw new IdentityError("Tailscale is not connected on this computer.")
    const servePort = this.deps.vault.readSettings(uid).tailnet!.servePort
    return {
      pairingUrl: buildTailnetPairingUrl({
        magicDnsName: network.magicDnsName,
        servePort,
        code: this.endpoint.issuePairingCode(),
      }),
      expiresInSeconds: 600,
    }
  }

  private async pairTailnet(pairingUrl: unknown): Promise<IdentityStatus> {
    if (typeof pairingUrl !== "string" || pairingUrl.length > 2048)
      throw new IdentityError("Paste a pairing link.")
    const uid = this.requireAccount()
    this.requireKey()
    const claimed = await claimTailnetPairing(
      pairingUrl,
      hostname()
        .replace(/\.local$/, "")
        .slice(0, 80),
      { fetchImpl: this.fetch, allowLoopback: this.deps.allowLoopbackPeers }
    )
    if (this.active !== uid)
      throw new IdentityError("The Ditto account changed.")
    const peers = this.readPeers(uid).filter(
      (peer) => peer.httpBaseUrl !== claimed.httpBaseUrl
    )
    peers.push({
      id: claimed.id,
      label: claimed.label,
      httpBaseUrl: claimed.httpBaseUrl,
      wsBaseUrl: claimed.wsBaseUrl,
      token: claimed.token,
      pairedAt: new Date(this.now()).toISOString(),
    })
    this.writePeers(uid, peers.slice(-16))
    return this.publish()
  }

  private peer(peerId: unknown): TailnetPeer {
    const uid = this.requireAccount()
    const peer = this.readPeers(uid).find(
      (candidate) => candidate.id === peerId
    )
    if (!peer) throw new IdentityError("Choose a paired computer.")
    return peer
  }

  private unpairTailnet(peerId: unknown): IdentityStatus {
    const uid = this.requireAccount()
    this.peer(peerId)
    this.writePeers(
      uid,
      this.readPeers(uid).filter((peer) => peer.id !== peerId)
    )
    return this.publish()
  }

  private revokeTailnet(peerId: unknown): IdentityStatus {
    if (typeof peerId !== "string")
      throw new IdentityError("Choose a paired computer.")
    this.requireAccount()
    if (!this.endpoint?.revoke(peerId)) {
      const uid = this.requireAccount()
      const grants = this.readGrants(uid)
      const next = grants.filter((grant) => grant.id !== peerId)
      if (next.length === grants.length)
        throw new IdentityError("Choose a paired computer.")
      this.deps.vault.writeSecret(uid, "tailnet-grants", JSON.stringify(next))
    }
    this.abortTasksForPeer(peerId)
    return this.publish()
  }

  private async reconnectTailnet(
    peerId: unknown
  ): Promise<{ online: boolean; status?: unknown }> {
    const peer = this.peer(peerId)
    if (!(await probeTailnetPeer(peer, this.fetch))) return { online: false }
    try {
      return {
        online: true,
        status: await callTailnetPeer(peer, "desktop.status", undefined, {
          ws: this.deps.ws,
        }),
      }
    } catch (error) {
      throw new IdentityError(
        redactSecrets(error instanceof Error ? error.message : String(error))
      )
    }
  }

  private requestTailnet(
    peerId: unknown,
    method: unknown,
    params: unknown
  ): Promise<unknown> {
    if (!TAILNET_METHODS.includes(method as TailnetMethod))
      throw new IdentityError("Unsupported Desktop request.")
    return callTailnetPeer(this.peer(peerId), method as TailnetMethod, params, {
      ws: this.deps.ws,
    })
  }

  private async uploadTailnet(
    peerId: unknown,
    payload: unknown,
    options?: unknown
  ): Promise<{
    uploadId: string
    bytes: number
    sha256: string
    mimeType: string
  }> {
    let bytes: Uint8Array
    if (payload instanceof Uint8Array) {
      bytes = payload
    } else if (payload instanceof ArrayBuffer) {
      bytes = new Uint8Array(payload)
    } else {
      throw new IdentityError("Provide binary attachment bytes to upload.")
    }
    const opts =
      options && typeof options === "object"
        ? (options as {
            mimeType?: unknown
            sha256?: unknown
            timeoutMs?: unknown
          })
        : {}
    const timeoutMs =
      typeof opts.timeoutMs === "number" &&
      Number.isFinite(opts.timeoutMs) &&
      opts.timeoutMs > 0
        ? Math.min(opts.timeoutMs, 30 * 60_000)
        : undefined
    return uploadTailnetFile(this.peer(peerId), bytes, {
      mimeType: typeof opts.mimeType === "string" ? opts.mimeType : undefined,
      sha256: typeof opts.sha256 === "string" ? opts.sha256 : undefined,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      fetchImpl: this.fetch,
    })
  }
}
