import type {
  LauncherAppEvent,
  LauncherChats,
  LauncherDictation,
  LauncherResult,
  LauncherSnapshot,
  LauncherPreferences,
  LauncherSettings,
} from "../../desktop/launcher/model"
import type { DesktopCapabilitiesBridge } from "./desktopCapabilities"
import type { DesktopChannelBridge, DesktopSyncBridge } from "./desktopChannels"
import type {
  PlaidLocalDisconnectOutcome,
  PlaidLocalQueryResult,
  PlaidLocalResult,
  PlaidLocalStatus,
  PlaidLocalSyncResult,
} from "../lib/plaidLocal"
export type DittoDesktopCommand = "new-chat" | "settings"

/** The Mac launcher bar. Its window has no account; this one answers for it. */
export interface DittoDesktopLauncherAPI {
  /** Main holds what the person did until a window reports ready. */
  ready(): Promise<unknown>
  /** Null when signed out. */
  publish(snapshot: LauncherSnapshot | null): Promise<unknown>
  results(query: string, results: LauncherResult[]): Promise<unknown>
  /** Where a message could go. Absent before the bar could send to chats. */
  chats?(chats: LauncherChats): Promise<unknown>
  dictation(dictation: LauncherDictation): Promise<unknown>
  /** An unsent prompt goes back to the bar with `reason`. */
  promptDone(id: string, sent: boolean, reason?: string): Promise<unknown>
  /** Absent before the bar could write in other chat apps. */
  fieldPicked?(id: string, index?: number | null): Promise<unknown>
  /** For the settings page. Absent on desktop builds without one. */
  preferences?(): Promise<LauncherPreferences | false>
  configure?(
    patch: Partial<LauncherSettings>
  ): Promise<LauncherPreferences | false>
  openKeyboardSettings?(): Promise<unknown>
  onEvent(callback: (event: LauncherAppEvent) => void): () => void
}

export interface DittoDesktopOAuthLoopbackAPI {
  /** Starts a one-shot 127.0.0.1 relay to apiBase's OAuth callback. */
  start(
    apiBase: string
  ): Promise<{ ok: true; port: number } | { error: string; ok: false }>
  /**
   * Arms the relay with the flow's OAuth state; it relays only a callback
   * carrying it. Absent on desktop builds older than the state check.
   */
  expect?(
    port: number,
    state: string
  ): Promise<{ ok: true } | { error: string; ok: false }>
  stop(port: number): Promise<unknown>
}

export type DittoDesktopOpenExternalResult =
  | { ok: true }
  | { error: string; ok: false }

export type DittoDesktopSmokeHookResult =
  | { ok: true }
  | { error: string; ok: false }

export type DittoDesktopAuthSessionClearResult =
  | { ok: true }
  | { error: string; ok: false }

export type DittoDesktopBrowserSignInProvider =
  | "google"
  | "apple"
  | "github"
  | "twitter"
  | "microsoft"

export type DittoDesktopBrowserSignInResult =
  /** `credential` is `OAuthCredential.toJSON()` output. */
  | { ok: true; credential: string }
  | { ok: false; code: "cancelled" | "timeout" | "failed" }

/** Desktop 3.5.3 shipped a Google-only bridge with this shape. */
export type DittoDesktopGoogleSignInResult =
  | { ok: true; idToken?: string; accessToken?: string }
  | { ok: false; code: "cancelled" | "timeout" | "failed" }

export type DittoDesktopDittoSignInResult =
  | { ok: true; customToken: string }
  | { ok: false; code: "cancelled" | "timeout" | "failed" }

export type DittoDesktopGoogleMessagesSignInResult =
  | { ok: true; cookies: Record<string, string> }
  | { ok: false; code: "closed" | "timeout" | "superseded" | "failed" }

export interface DittoDesktopGoogleMessagesAPI {
  supportsWebPairing?: boolean
  setSending?(id: string, enabled: boolean): Promise<boolean>
  openPrivateWindow?(): Promise<{ ok: boolean }>
  signIn(): Promise<DittoDesktopGoogleMessagesSignInResult>
  cancelSignIn(): Promise<{ ok: boolean }>
}

export interface DittoDesktopAuthAPI {
  /** Single-button sign-in through auth.heyditto.ai in the default browser. */
  dittoSignIn?(options: {
    pairingCode: string
  }): Promise<DittoDesktopDittoSignInResult>
  cancelDittoSignIn?(): Promise<{ ok: boolean }>
  /**
   * Providers this shell's browser sign-in accepts. Shells before Microsoft
   * sign-in (DITTO-2113) do not publish it.
   */
  browserSignInProviders?: readonly string[]
  /** Signs in with a social provider in the default browser. */
  browserSignIn?(options: {
    provider: DittoDesktopBrowserSignInProvider
    /** Six digits shown in the app and on the browser page for the person to match. */
    pairingCode: string
  }): Promise<DittoDesktopBrowserSignInResult>
  cancelBrowserSignIn?(): Promise<{ ok: boolean }>
  /** Google-only bridge in desktop 3.5.3. */
  googleSignIn?(options: {
    pairingCode: string
  }): Promise<DittoDesktopGoogleSignInResult>
  cancelGoogleSignIn?(): Promise<{ ok: boolean }>
}

/** Why the desktop's own key could not answer. */
export type DittoDesktopLocalWalletCode =
  /** This computer cannot seal a key (no keychain), so none is created. */
  | "unavailable"
  /** The message is not a Ditto sign-in challenge for this key. */
  | "refused"
  /** Signing was asked for before the key existed. */
  | "missing"
  | "failed"

export type DittoDesktopLocalWalletResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: DittoDesktopLocalWalletCode }

/**
 * Desktop instant start (DITTO-3077): an ed25519 Bittensor key the desktop
 * app creates on this computer and keeps sealed in the OS keychain. The
 * private key never crosses this bridge.
 */
export interface DittoDesktopLocalWalletAPI {
  /** Reads nothing secret and creates nothing. */
  status(): Promise<{
    /** The keychain can seal a key here. */
    available: boolean
    /** A key was already created on this computer. */
    hasWallet: boolean
    /** This launch is the app's first on this computer. */
    freshInstall: boolean
  }>
  /** The key's SS58 (prefix 42) address; creates the key on first use. */
  address(): Promise<DittoDesktopLocalWalletResult<string>>
  /** 0x-hex Ed25519 signature over a Ditto sign-in challenge's UTF-8 bytes. */
  signChallenge(message: string): Promise<DittoDesktopLocalWalletResult<string>>
}

export type DittoDesktopGammaWalletCode =
  | "unavailable"
  | "missing"
  | "refused"
  | "unsupported"
  | "cancelled"
  | "offline"
  | "failed"

export type DittoDesktopGammaResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: DittoDesktopGammaWalletCode }

export interface DittoDesktopGammaKeyStatus {
  available: boolean
  hasKey: boolean
  address: string | null
  cryptoType: "ed25519" | "sr25519" | null
  /** "desktop": a key this app made; "btcli": a sealed copy of a btcli hotkey. */
  source: "desktop" | "btcli" | null
  btcli: { wallet: string; hotkey: string } | null
}

export interface DittoDesktopGammaServices {
  netuid: number
  /** The publisher (service) hotkey every request is bound to. */
  publisher: string
  inferenceBase: string
  balanceUrl: string
  defaultModel: string | null
}

export interface DittoDesktopGammaBalance {
  hotkey: string
  credited_usd: string
  used_usd: string
  remaining_usd: string
}

/**
 * The no-sign-in gamma path (DITTO-2803, Gamma Integration Standard V1.3
 * §4a). A payment hotkey kept in the main process, separate from the
 * instant-start key; the renderer never sees a secret.
 */
export interface DittoDesktopGammaWalletAPI {
  status(): Promise<DittoDesktopGammaResult<DittoDesktopGammaKeyStatus>>
  /** The payment hotkey's SS58; creates a dedicated key on first use. */
  address(): Promise<DittoDesktopGammaResult<string>>
  services(): Promise<DittoDesktopGammaResult<DittoDesktopGammaServices>>
  /** The public balance for the payment hotkey. */
  balance(): Promise<DittoDesktopGammaResult<DittoDesktopGammaBalance>>
  /** Native chooser + confirmation in main; seals a copy of the hotkey. */
  importBtcliHotkey(): Promise<
    DittoDesktopGammaResult<DittoDesktopGammaKeyStatus>
  >
  /** One btauth/1-signed request to an allowlisted Ditto Router route. */
  request(request: {
    method: string
    url: string
    body?: string
    sessionId?: string
  }): Promise<
    DittoDesktopGammaResult<{
      status: number
      contentType: string
      body: string
    }>
  >
}

/** Sign in with Bittensor (DITTO-2803). Shells before it do not publish this. */
export interface DittoDesktopBittensorAPI {
  /** Whether a `btcli` executable is on PATH or in a usual install location. */
  btcliAvailable(): Promise<boolean>
  /** Shells before DITTO-3077 do not publish this. */
  localWallet?: DittoDesktopLocalWalletAPI
  /** Shells before the V1.3 gamma path do not publish this. */
  gammaWallet?: DittoDesktopGammaWalletAPI
}

/** desktop/update.ts DesktopUpdateSnapshot, as the renderer receives it. */
export interface DittoDesktopUpdateSnapshot {
  kind:
    | "idle"
    | "checking"
    | "current"
    | "available"
    | "downloading"
    | "ready"
    | "error"
    | "uncertain"
  version: string | null
  currentVersion: string
  percent: number | null
  manual: boolean
  failed: "check" | "download" | null
  checkedAt: number | null
  seq: number
  autoUpdateWhenIdle?: boolean
  idleRestartBlockedReasons?: string[]
}

/**
 * Software updates for the sidebar button. Shells before the button do not
 * publish it; builds without the updater answer `state()` with null.
 */
export interface DittoDesktopUpdatesAPI {
  /** The current state; also subscribes this page to `onState`. */
  state(): Promise<unknown>
  check(): Promise<unknown>
  /** Download the offered release, or retry one that failed. */
  download(): Promise<unknown>
  /** Quit, install the staged release and reopen. */
  install(): Promise<unknown>
  /** Opt in or out of idle-only automatic downloads and restarts. */
  setAutoUpdateWhenIdle?(enabled: boolean): Promise<unknown>
  onState(callback: (state: unknown) => void): () => void
}

export interface DittoDesktopPlaidLocalAPI {
  hasLocalData(): Promise<
    | { readonly ok: true; readonly hasLocalData: boolean }
    | { readonly ok: false }
  >
  status(options: {
    flagEnabled: boolean
  }): Promise<PlaidLocalResult<PlaidLocalStatus>>
  configureByoCredentials(options: {
    flagEnabled: boolean
    clientId: string
    secret: string
  }): Promise<PlaidLocalResult<{ configured: true }>>
  connect(options: {
    flagEnabled: boolean
    environment?: "sandbox" | "production"
    byoCredentials?: { clientId: string; secret: string }
  }): Promise<PlaidLocalResult<PlaidLocalStatus>>
  sync(options: {
    flagEnabled: boolean
    connectionId?: string
  }): Promise<PlaidLocalSyncResult>
  query(options: {
    flagEnabled: boolean
    accountId?: string
    limit?: number
    days?: number
    search?: string
    includePending?: boolean
  }): Promise<PlaidLocalResult<PlaidLocalQueryResult>>
  disconnect(): Promise<PlaidLocalResult<PlaidLocalDisconnectOutcome>>
}

export type DittoDesktopOAuthAuthorizeMode = "popup" | "system-browser"

export type DittoDesktopOAuthAuthorizeResult =
  | { ok: true; callbackUrl: string; usedFallbackPopup?: boolean }
  | {
      ok: false
      code:
        | "cancelled"
        | "timeout"
        | "failed"
        | "invalid"
        | "open_failed"
        | "state_mismatch"
    }

export interface DittoDesktopOAuthAPI {
  authorize(options: {
    authorizationUrl: string
    redirectUri: string
    flowId?: string
    mode?: DittoDesktopOAuthAuthorizeMode
    fallbackToPopup?: boolean
  }): Promise<DittoDesktopOAuthAuthorizeResult>
  cancel(flowId?: string): Promise<{ ok: boolean }>
}

export interface DittoDesktopAPI {
  platform: "electron"
  releaseChannel?: string
  oauth?: DittoDesktopOAuthAPI
  updates?: DittoDesktopUpdatesAPI
  bittensor?: DittoDesktopBittensorAPI
  capabilities?: DesktopCapabilitiesBridge
  channels?: DesktopChannelBridge & DesktopSyncBridge
  local?: DittoDesktopLocalAPI
  sessionStart?: DittoDesktopSessionStartAPI
  legacyImport?: DittoDesktopLegacyImportAPI
  identity?: DittoDesktopIdentityAPI
  computerLive?: DittoDesktopComputerLiveAPI
  computerLocalPolicy?: DittoDesktopComputerLocalPolicyAPI
  computerPermissions?: DittoDesktopComputerPermissionsAPI
  computerRelay?: DittoDesktopComputerRelayAPI
  localBrowser?: DittoDesktopLocalBrowserAPI
  edgeNode?: DittoDesktopEdgeNodeAPI
  macRunner?: DittoDesktopMacRunnerAPI
  launcher?: DittoDesktopLauncherAPI
  egressTunnel?: DittoDesktopEgressTunnelAPI
  googleMessages?: DittoDesktopGoogleMessagesAPI
  securityKeyBridge?: DittoDesktopSecurityKeyBridgeAPI
  plaidLocal?: DittoDesktopPlaidLocalAPI
  agentTraceBackup?: DittoDesktopAgentTraceBackupAPI
  xLocalAuth?: DittoDesktopXLocalAuthAPI
  xWrite?: DittoDesktopXWriteAPI
  instagramLocalAuth?: DittoDesktopInstagramLocalAuthAPI
  instagramWrite?: DittoDesktopInstagramWriteAPI
  auth?: DittoDesktopAuthAPI
  clearAuthSession(): Promise<DittoDesktopAuthSessionClearResult>
  openPasskeySettings?(): Promise<boolean>
  /**
   * Open one chat in a pop-out window of its own; a second call for the same
   * chat focuses that window. Absent on desktop builds that predate it.
   */
  openThreadWindow?(threadId: string): Promise<boolean>
  openExternal(url: string): Promise<DittoDesktopOpenExternalResult>
  /**
   * MCP OAuth loopback relay (backend docs/mcp-oauth-loopback-relay.md).
   * Absent on desktop builds that predate it.
   */
  oauthLoopback?: DittoDesktopOAuthLoopbackAPI
  persistWindowStateForSmoke(): Promise<DittoDesktopSmokeHookResult>
  onCommand(callback: (command: DittoDesktopCommand) => void): () => void
}

export interface DesktopLocalRun {
  id: number
  workspace: string
  prompt: string
  response: string
  status: string
  provider: string
  session_id: string | null
}

export interface DesktopLocalStatus {
  workspace: string | null
  /** The saved project was removed or replaced while Ditto was closed. */
  workspaceReplaced?: boolean
  providers: { id: string; name: string; available: boolean; detail: string }[]
  runs: DesktopLocalRun[]
  active: number[]
}

export type DesktopLocalResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

export interface DittoDesktopLocalAPI {
  networkStatus(): Promise<
    DesktopLocalResult<{
      magicDnsName: string | null
      tailnetIpv4Addresses: readonly string[]
      httpsServeEnabled: boolean | null
    }>
  >
  status(): Promise<DesktopLocalResult<DesktopLocalStatus>>
  chooseWorkspace(): Promise<DesktopLocalResult<DesktopLocalStatus>>
  run(
    provider: string,
    prompt: string,
    sessionId?: string
  ): Promise<DesktopLocalResult<{ id: number; sessionId: string }>>
  cancel(id: number): Promise<DesktopLocalResult<boolean>>
  onEvent(
    callback: (event: { id: number; type: string; text?: string }) => void
  ): () => void
}

export interface DesktopLegacyImportFailure {
  reason: string
  failedAt: string
}

export type DesktopLegacyImportStatus =
  | { state: "absent"; lastFailure?: DesktopLegacyImportFailure }
  | {
      state: "blocked"
      reason: string
      lastFailure?: DesktopLegacyImportFailure
    }
  | { state: "pending" }
  | { state: "imported"; importedAt: string }
  | {
      state: "ready"
      reviewID: string
      bytes: number
      files: { relative: string; bytes: number }[]
      unhandled: string[]
      excluded: string[]
      setAside: string[]
      lastFailure?: DesktopLegacyImportFailure
    }

/** Inference routes heyditto can launch a harness on (host protocol v1.2). */
export type DesktopSessionStartRoute = "router" | "cliproxy" | "native"

/**
 * How much a started session may do without asking: prompts surface to
 * Ditto, edits are accepted, or every check is bypassed.
 */
export type DesktopSessionStartPermissionMode =
  | "default"
  | "acceptEdits"
  | "bypass"

/** One harness in `heyditto harnesses --json`. */
export interface DesktopSessionStartHarness {
  id: string
  name: string
  installed: boolean
  version?: string
  /** null: heyditto cannot tell. */
  signedIn: boolean | null
  /** heyditto can start it headless when Ditto asks. */
  startable: boolean
  inference: DesktopSessionStartRoute[]
  models?: Partial<Record<DesktopSessionStartRoute, string[]>>
}

/** The machine inventory the bundled heyditto reports (HostInventory v1). */
export interface DesktopFleetGrant {
  orgId: string
  workflowId: string
  projectPath: string
}

export interface DesktopSessionStartInventory {
  fleet?: {
    orgId: string
    workflowId: string
    project: string
    quotaRemainingPercent: number
  }
  version: 1
  collectedAt: string
  heyditto: { version: string; source: "cli" | "desktop" }
  profile: string | null
  defaultInference: DesktopSessionStartRoute | null
  router: { available: boolean; endpoint?: string }
  cliproxy: { state: string; available: boolean; models?: string[] }
  projects: { name: string; path: string; git: boolean }[]
  harnesses: DesktopSessionStartHarness[]
}

/** A session Ditto started on this computer. */
export interface DesktopSessionStartSession {
  requestId: string
  sessionId: string | null
  harness: string
  harnessName: string | null
  project: string
  sessionMode?: "chat" | "coding"
  model: string | null
  inference: DesktopSessionStartRoute | null
  permissionMode: string
  title: string | null
  /** started: heyditto launched it, but Desktop can't watch or stop it. */
  status: "running" | "stopping" | "ended" | "started"
  startedAt: string
  endedAt: string | null
  stoppable: boolean
}

export interface DesktopSessionStartStatus {
  fleetGrant?: DesktopFleetGrant | null
  /** This account turned it on for this computer. */
  enabled: boolean
  /** The most permissive mode Ditto may start sessions with here. */
  permissionMode: DesktopSessionStartPermissionMode
  machineName: string
  /** The host connection is online and advertising for this computer. */
  connected: boolean
  cliAvailable: boolean
  cliVersion: string | null
  inventoryState: "off" | "loading" | "ready" | "outdated" | "unavailable"
  inventory: DesktopSessionStartInventory | null
  /** Additional approved project folders saved for this account. */
  projectPaths: readonly string[]
  sessions: DesktopSessionStartSession[]
}

export type DesktopSessionStartReply<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

export interface DittoDesktopSessionStartAPI {
  setFleetGrant?(
    uid: string,
    grant: DesktopFleetGrant | null
  ): Promise<DesktopSessionStartReply<DesktopSessionStartStatus>>
  status(
    uid: string
  ): Promise<DesktopSessionStartReply<DesktopSessionStartStatus>>
  setEnabled(
    uid: string,
    enabled: boolean
  ): Promise<DesktopSessionStartReply<DesktopSessionStartStatus>>
  refresh(
    uid: string
  ): Promise<DesktopSessionStartReply<DesktopSessionStartStatus>>
  setPermissionMode(
    uid: string,
    mode: DesktopSessionStartPermissionMode
  ): Promise<DesktopSessionStartReply<DesktopSessionStartStatus>>
  addProject?(
    uid: string
  ): Promise<DesktopSessionStartReply<DesktopSessionStartStatus>>
  removeProject?(
    uid: string,
    projectPath: string
  ): Promise<DesktopSessionStartReply<DesktopSessionStartStatus>>
  stop(
    uid: string,
    requestId: string
  ): Promise<DesktopSessionStartReply<{ stopped: boolean }>>
  onEvent(callback: (event: { type: "changed" }) => void): () => void
}

export interface DittoDesktopLegacyImportAPI {
  inspect(uid: string): Promise<DesktopLocalResult<DesktopLegacyImportStatus>>
  schedule(
    uid: string,
    reviewID: string
  ): Promise<DesktopLocalResult<DesktopLegacyImportStatus>>
  restart(): Promise<DesktopLocalResult<undefined>>
}

export type DesktopIdentityResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message?: string }

/** What the desktop shell reports; it never includes a key, token or device code. */
export interface DesktopIdentityStatus {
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

export interface DesktopDeviceStatus {
  online?: boolean
  enabled?: boolean
  revoked?: boolean
  presence?: "online" | "idle" | "asleep" | "locked" | "offline" | "revoked"
  detail?: string
  hostId?: string | null
  pairedCount?: number
}

export interface DesktopDeviceKeyStatus {
  hasKey: boolean
  deviceId: string
  hostId: string | null
  keyAlg: "ed25519" | "p256" | null
  fingerprint: string | null
  storage: "secure_enclave" | "keychain" | null
}

export interface DesktopDeviceEnrollmentStart {
  status: "pending" | "already_enrolled"
  enrollment?: {
    id: string
    code?: string
    status: string
    deviceName: string
    keyAlg: string
    keyFingerprint: string
    expiresAt: string
  }
  host?: {
    id: string
    name: string
    displayName?: string
    presence?: string
  }
}

export interface DesktopDeviceEnrollmentPoll {
  enrollment: {
    id: string
    status: "pending" | "approved" | "denied" | "expired"
    deviceName: string
    keyFingerprint: string
    expiresAt: string
    host?: {
      id: string
      name: string
      displayName?: string
    }
  }
}

export interface DesktopRemoteStatus {
  running?: boolean
  provider?: string
  detail?: string
  available?: boolean
}

export interface DesktopTailnetNetwork {
  magicDnsName: string | null
  tailnetIpv4Addresses: readonly string[]
  httpsServeEnabled: boolean | null
}

export type DesktopIdentityEvent =
  | { type: "status"; status: DesktopIdentityStatus }
  | { type: "devices"; status: DesktopDeviceStatus }
  | { type: "remote"; status: DesktopRemoteStatus }
  | { type: "teleport-progress"; progress: string }

type IdentityCall<T> = Promise<DesktopIdentityResult<T>>

export interface DittoDesktopIdentityAPI {
  setActiveAccount(uid: string | null): IdentityCall<DesktopIdentityStatus>
  status(): IdentityCall<DesktopIdentityStatus>
  signOut(uid: string): IdentityCall<DesktopIdentityStatus>
  unlink(): IdentityCall<DesktopIdentityStatus>
  setSessionPersistenceEnabled?(
    enabled: boolean
  ): IdentityCall<{ enabled: boolean }>
  startLink(): IdentityCall<DesktopIdentityStatus>
  pollLink(): IdentityCall<{
    kind: "linked" | "pending" | "slow-down" | "expired" | "denied"
  }>
  cancelLink(): IdentityCall<DesktopIdentityStatus>
  openLinkInBrowser(): IdentityCall<boolean>
  devicesStatus(): IdentityCall<DesktopDeviceStatus>
  startDevices(): IdentityCall<DesktopDeviceStatus>
  stopDevices(): IdentityCall<DesktopDeviceStatus>
  deviceKeyStatus?(): IdentityCall<DesktopDeviceKeyStatus>
  startDeviceEnrollment?(): IdentityCall<DesktopDeviceEnrollmentStart>
  pollDeviceEnrollment?(
    enrollmentId: string
  ): IdentityCall<DesktopDeviceEnrollmentPoll>
  listDevices(): IdentityCall<
    { id: string; name?: string; online?: boolean; paired?: boolean }[]
  >
  devicePairCode(): IdentityCall<{ code?: string; expiresAt?: string }>
  claimDevice(code: string): IdentityCall<unknown>
  unpairDevice(peer: string): IdentityCall<unknown>
  requestDevice(
    peer: string,
    method: string,
    params?: unknown
  ): IdentityCall<unknown>
  remoteStatus(): IdentityCall<DesktopRemoteStatus>
  startRemote(
    provider: string,
    endpoint?: string
  ): IdentityCall<DesktopRemoteStatus>
  stopRemote(): IdentityCall<DesktopRemoteStatus>
  remoteEndpoints(): IdentityCall<
    { id?: string; slug?: string; name?: string }[]
  >
  teleportPlan(): IdentityCall<unknown>
  teleportList(): IdentityCall<unknown>
  teleportPush(launchCloud: boolean, endpoint?: string): IdentityCall<unknown>
  tailnetStatus(): IdentityCall<DesktopTailnetNetwork>
  enrollTailnet(consent: string): IdentityCall<DesktopIdentityStatus>
  disenrollTailnet(): IdentityCall<DesktopIdentityStatus>
  tailnetPairingLink(): IdentityCall<{
    pairingUrl: string
    expiresInSeconds: number
  }>
  pairTailnet(pairingUrl: string): IdentityCall<DesktopIdentityStatus>
  unpairTailnet(peerId: string): IdentityCall<DesktopIdentityStatus>
  revokeTailnet(peerId: string): IdentityCall<DesktopIdentityStatus>
  reconnectTailnet(
    peerId: string
  ): IdentityCall<{ online: boolean; status?: unknown }>
  requestTailnet(
    peerId: string,
    method: string,
    params?: unknown
  ): IdentityCall<unknown>
  onEvent(callback: (event: DesktopIdentityEvent) => void): () => void
}

export type DesktopComputerLiveResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

export interface DesktopComputerLiveStatus {
  available: boolean
  computer: {
    enabled: boolean
    running: boolean
    accessibility: boolean
    screenRecording: boolean
  }
  live: { active: boolean }
}

export type DesktopOverlayAction =
  | "toggle-mute"
  | "stop"
  | "restart"
  | "toggle-computer-use"
  | "toggle-camera"
  | "focus-app"
  | "approve"
  | "decline"

export interface DesktopLiveMirrorSnapshot {
  state: string
  mood: string
  motion?: string
  emoteSeq?: number
  level: number
  muted: boolean
  status: string
  caption: string | null
  agent: string | null
  shape: string
  tint: string
  rimColor: string
  coreColor: string
  headColor: string
  startedAt: number | null
  cameraOn: boolean
  cameraVisible: boolean
  cameraAvailable: boolean
  computerUseAvailable: boolean
  computerUseEnabled: boolean
  computerUseActive: boolean
  pendingApproval: {
    id: string
    title: string
    summary: string | null
    delegated?: boolean
  } | null
}

export interface DesktopCapturedScreenFrame {
  data: string
  mimeType: string
  width: number
  height: number
  display: {
    x: number
    y: number
    width: number
    height: number
    scaleFactor: number
  }
}

export interface DesktopFrontmostApp {
  app: string
  bundleId?: string
  title?: string
  isDitto: boolean
}

export interface DesktopToolOutcome {
  ok: boolean
  result?: unknown
  error?: string
}

export type DesktopComputerLiveEvent =
  | { type: "computer-enabled"; enabled: boolean }
  | { type: "live-active"; active: boolean }
  | { type: "live-state"; state: string }
  | { type: "live-token-request"; id: string }
  | { type: "live-toggle-request" }
  | { type: "live-stop-request"; reason: string }
  | {
      type: "overlay-action"
      action: DesktopOverlayAction
      approvalId?: string
    }
  | { type: "overlay-gone"; reason: string }

/** Computer Use and Unified Live (desktop/preloadComputerLive.ts). */
export interface DittoDesktopComputerLiveAPI {
  status(): Promise<DesktopComputerLiveResult<DesktopComputerLiveStatus>>
  setAvailable(
    available: boolean
  ): Promise<DesktopComputerLiveResult<DesktopComputerLiveStatus>>
  /** `uid` lets main turn Computer Use back on for an account that enabled it. */
  setSignedIn?(
    signedIn: boolean,
    uid?: string
  ): Promise<DesktopComputerLiveResult<boolean>>
  openSetup(): Promise<DesktopComputerLiveResult<boolean>>
  revoke(): Promise<DesktopComputerLiveResult<DesktopComputerLiveStatus>>
  liveToggle(): Promise<DesktopComputerLiveResult<boolean>>
  liveStatus(): Promise<DesktopComputerLiveResult<{ active: boolean }>>
  liveStop(): Promise<DesktopComputerLiveResult<boolean>>
  liveTokenReply(
    id: string,
    reply: { token?: string; error?: string }
  ): Promise<DesktopComputerLiveResult<boolean>>
  overlayOpen?(): Promise<DesktopComputerLiveResult<boolean>>
  overlayClose?(): Promise<DesktopComputerLiveResult<boolean>>
  overlayUpdate?(
    snapshot: DesktopLiveMirrorSnapshot
  ): Promise<DesktopComputerLiveResult<boolean>>
  focusMainWindow?(): Promise<DesktopComputerLiveResult<boolean>>
  openVoiceSocket?(
    url: string,
    relay: (
      kind: "open" | "close" | "error" | "message",
      data?: string,
      step?: () => Promise<DesktopComputerLiveResult<boolean>>
    ) => void
  ): null | {
    readyState(): number
    bufferedAmount(): number
    send(data: string): void
    close(): void
  }
  computerSessionStart?(): Promise<DesktopComputerLiveResult<boolean>>
  computerSessionStop?(
    reason?: string
  ): Promise<DesktopComputerLiveResult<boolean>>
  captureScreen?(options?: {
    maxWidth?: number
    quality?: number
  }): Promise<DesktopComputerLiveResult<DesktopCapturedScreenFrame>>
  frontmost?(): Promise<DesktopComputerLiveResult<DesktopFrontmostApp>>
  runComputerTool?(
    name: string,
    args: unknown
  ): Promise<DesktopComputerLiveResult<DesktopToolOutcome>>
  liveClientContext(message: unknown): void
  onEvent(callback: (event: DesktopComputerLiveEvent) => void): () => void
}

export type DesktopComputerPermissionPane = "accessibility" | "screenRecording"

export type DesktopComputerPermissionsResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message?: string }

/**
 * macOS TCC permission onboarding snapshot for Ditto Computer Use.app
 * (DITTO-3255). Read-only inspection + local System Settings deep-links only;
 * never activates remote control.
 */
export interface DesktopComputerPermissionsStatus {
  supported: boolean
  platform: string
  helperBundleId: string
  helperRunning: boolean
  checked: boolean
  accessibility: boolean
  screenRecording: boolean
  checkedAt: string | null
  error: string | null
}

/** Computer Use permission onboarding bridge (desktop/preloadComputerPermissions.ts). */
export type DesktopComputerLocalPolicyResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message?: string }

export interface DesktopComputerBuiltinDeniedApp {
  id: string
  label: string
}

export interface DesktopComputerLocalPolicyStatus {
  supported: boolean
  platform: string
  hotkey: string
  hotkeyRegistered: boolean
  trayActive: boolean
  localStopped: boolean
  localStoppedAt: string | null
  localStoppedReason: string | null
  deniedApps: string[]
  builtinDeniedApps: DesktopComputerBuiltinDeniedApp[]
  logPath: string
}

export interface DesktopComputerLocalLogEntry {
  ts: string
  toolName: string
  decision: string
  outcome: string
  code?: string
  reason?: string
  targetApp?: string
  args?: Record<string, unknown>
}

export interface DittoDesktopComputerLocalPolicyAPI {
  status(): Promise<
    DesktopComputerLocalPolicyResult<DesktopComputerLocalPolicyStatus>
  >
  stop(
    reason?: string
  ): Promise<DesktopComputerLocalPolicyResult<DesktopComputerLocalPolicyStatus>>
  resume(): Promise<
    DesktopComputerLocalPolicyResult<DesktopComputerLocalPolicyStatus>
  >
  addDeniedApp(
    app: string
  ): Promise<DesktopComputerLocalPolicyResult<DesktopComputerLocalPolicyStatus>>
  removeDeniedApp(
    app: string
  ): Promise<DesktopComputerLocalPolicyResult<DesktopComputerLocalPolicyStatus>>
  setDeniedApps(
    apps: string[]
  ): Promise<DesktopComputerLocalPolicyResult<DesktopComputerLocalPolicyStatus>>
  readLog(
    limit?: number
  ): Promise<DesktopComputerLocalPolicyResult<DesktopComputerLocalLogEntry[]>>
  onStatus(
    callback: (status: DesktopComputerLocalPolicyStatus) => void
  ): () => void
}

export interface DittoDesktopComputerPermissionsAPI {
  setAvailable?(
    available: boolean
  ): Promise<DesktopComputerPermissionsResult<boolean>>
  status(): Promise<
    DesktopComputerPermissionsResult<DesktopComputerPermissionsStatus>
  >
  check(): Promise<
    DesktopComputerPermissionsResult<DesktopComputerPermissionsStatus>
  >
  openSystemSettings(
    pane: DesktopComputerPermissionPane
  ): Promise<DesktopComputerPermissionsResult<DesktopComputerPermissionsStatus>>
  restartHelper(): Promise<
    DesktopComputerPermissionsResult<DesktopComputerPermissionsStatus>
  >
  revealHelper(): Promise<DesktopComputerPermissionsResult<boolean>>
  onStatus(
    callback: (status: DesktopComputerPermissionsStatus) => void
  ): () => void
}

export type DesktopEdgeNodeResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

/**
 * The Ditto Edge shadow node on this computer (desktop/preloadEdgeNode.ts).
 * `waiting_for_lane` means Ditto has not opened the shadow test yet.
 */
export interface DesktopEdgeNodeStatus {
  enabled: boolean
  state: "off" | "waiting_for_lane" | "running" | "error"
  nodeId: string | null
  heldObjects: number
  heldBytes: number
  quotaBytes: number
  /** Epoch milliseconds of the last poll Platform answered. */
  lastPollAt: number | null
  /** Epoch milliseconds of the next poll or retry. */
  nextAttemptAt: number | null
}

export interface DittoDesktopEdgeNodeAPI {
  status(): Promise<DesktopEdgeNodeResult<DesktopEdgeNodeStatus>>
  setEnabled(
    enabled: boolean
  ): Promise<DesktopEdgeNodeResult<DesktopEdgeNodeStatus>>
  onStatus(callback: (status: DesktopEdgeNodeStatus) => void): () => void
}

export type DesktopMacRunnerResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message?: string }

export type DesktopMacRunnerRiskId =
  | "separate_sidecar_bsl"
  | "isolated_vm_workloads"
  | "managed_sn118_gamma_credits"
  | "hardware_power_beta_risks"

export interface DesktopMacRunnerConsentInput {
  consentVersion: string
  acknowledgedRiskIds: readonly string[]
}

export interface DesktopMacRunnerConsentReceipt {
  consentVersion: "mac-compute-v1"
  acknowledgedAt: string
  acknowledgedRiskIds: readonly DesktopMacRunnerRiskId[]
}

export interface DesktopMacRunnerQuietHours {
  enabled: boolean
  startHour: number
  endHour: number
}

export interface DesktopMacRunnerPreferences {
  idleOnly: boolean
  pauseOnBattery: boolean
  maxVmSlots: 1 | 2
  quietHours: DesktopMacRunnerQuietHours | null
}

export interface DesktopMacRunnerPreferencesPatch {
  idleOnly?: boolean
  pauseOnBattery?: boolean
  maxVmSlots?: 1 | 2
  quietHours?: DesktopMacRunnerQuietHours | null
}

export interface DesktopMacRunnerHardwareSummary {
  chipModel: string | null
  hardwareModel: string | null
  unifiedMemoryBytes: number | null
  totalPhysicalCores: number | null
  activeVmSlots: number
  maxVmSlots: number
  availableVmSlots: number
}

export interface DesktopMacRunnerSecurityPosture {
  tier2Eligible: boolean
  highestEligibleTier: string
  blockingReasons: readonly string[]
  sipEnabled: boolean | null
  ssvSealed: boolean | null
  hardenedRuntime: boolean | null
  secureEnclaveKeyBacked: boolean | null
  collectedAt: string | null
}

export interface DesktopMacRunnerCreditsSummary {
  mode: "managed_sn118_gamma_credits"
  settlementAsset: "ditto_credits"
  cashPayoutSupported: false
  sn118Netuid: number
  managedRegistrationStatus: "not_enrolled" | "pending_sync" | "active"
  pendingCreditsUsd: string
  lifetimeCreditsUsd: string
  lastSyncedAt: string | null
  platformEndpoint: string
}

export type DesktopMacRunnerState =
  | "unsupported_platform"
  | "not_installed"
  | "stopped"
  | "starting"
  | "running"
  | "paused"
  | "error"

/**
 * Ditto Mac Compute sidecar status (desktop/preloadMacRunner.ts).
 */
export interface DesktopMacRunnerStatus {
  supported: boolean
  unsupportedReason: "unsupported_platform" | null
  platform: string
  state: DesktopMacRunnerState
  installed: boolean
  installedVersion: string | null
  running: boolean
  enabled: boolean
  paused: boolean
  manifestConfigured: boolean
  usingDevOverride: boolean
  consent: DesktopMacRunnerConsentReceipt | null
  consentValid: boolean
  preferences: DesktopMacRunnerPreferences
  hardware: DesktopMacRunnerHardwareSummary | null
  securityPosture: DesktopMacRunnerSecurityPosture | null
  credits: DesktopMacRunnerCreditsSummary
  lastError: { code: string; message: string } | null
}

export interface DesktopMacRunnerManifest {
  version: string
  license: "BSL-1.1"
  repo: string
  fallbackRepos: readonly string[]
  mirrorBaseUrl: string | null
  assetFilename: string
  sha256Pinned: boolean
  sha256: string | null
  requiredConsentVersion: "mac-compute-v1"
  requiredRiskIds: readonly DesktopMacRunnerRiskId[]
}

export interface DesktopMacRunnerAttestationReport {
  payload: Record<string, unknown>
  publicKeyPEM: string
  publicKeyBase64: string
  signatureAlgorithm: string
  signatureBase64: string
}

export interface DittoDesktopMacRunnerAPI {
  status(): Promise<DesktopMacRunnerResult<DesktopMacRunnerStatus>>
  getManifest(): Promise<DesktopMacRunnerResult<DesktopMacRunnerManifest>>
  install(
    consent: DesktopMacRunnerConsentInput
  ): Promise<DesktopMacRunnerResult<DesktopMacRunnerStatus>>
  uninstall(): Promise<DesktopMacRunnerResult<DesktopMacRunnerStatus>>
  setEnabled(
    enabled: boolean,
    consent?: DesktopMacRunnerConsentInput
  ): Promise<DesktopMacRunnerResult<DesktopMacRunnerStatus>>
  setPaused(
    paused: boolean
  ): Promise<DesktopMacRunnerResult<DesktopMacRunnerStatus>>
  updatePreferences(
    patch: DesktopMacRunnerPreferencesPatch
  ): Promise<DesktopMacRunnerResult<DesktopMacRunnerStatus>>
  attest(
    challenge: string
  ): Promise<DesktopMacRunnerResult<DesktopMacRunnerAttestationReport>>
  onStatus(callback: (status: DesktopMacRunnerStatus) => void): () => void
}

export type DesktopEgressTunnelResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

/**
 * Residential egress tunnel for Ditto's cloud computer browser
 * (desktop/preloadEgressTunnel.ts).
 */
export interface DesktopEgressTunnelStatus {
  enabled: boolean
  state: "off" | "disconnected" | "connecting" | "connected"
  connected: boolean
  replaced?: boolean
  revoked?: boolean
  authFailed?: boolean
  deviceId?: string
  deviceKind?: string
  leaseExpiresAt?: string
  seq?: number
  activeStreams: number
  totalStreams: number
  bytesSent: number
  bytesReceived: number
  timezone: string
  locale: string
  platform: string
}

export interface DittoDesktopEgressTunnelAPI {
  status(): Promise<DesktopEgressTunnelResult<DesktopEgressTunnelStatus>>
  setEnabled(
    enabled: boolean
  ): Promise<DesktopEgressTunnelResult<DesktopEgressTunnelStatus>>
  link(
    uid: string,
    token: string,
    apiBase: string
  ): Promise<DesktopEgressTunnelResult<DesktopEgressTunnelStatus>>
  unlink(): Promise<DesktopEgressTunnelResult<DesktopEgressTunnelStatus>>
  refreshEnv?(): Promise<DesktopEgressTunnelResult<DesktopEgressTunnelStatus>>
  onStatus(callback: (status: DesktopEgressTunnelStatus) => void): () => void
}

export type DesktopComputerRelayResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string }

export interface DesktopComputerRelayStatus {
  seq?: number
  state: "off" | "disconnected" | "connecting" | "connected"
  connected: boolean
  enabled: boolean
  localStopped: boolean
  suspended?: boolean
  leaseID: string
  hostId: string
  computerId: string
  deviceId: string
  detail: string
  revoked?: boolean
  replaced?: boolean
  disabled?: boolean
  authFailed?: boolean
}

export interface DittoDesktopComputerRelayAPI {
  status(): Promise<DesktopComputerRelayResult<DesktopComputerRelayStatus>>
  link(
    uid: string,
    token: string,
    apiBase: string
  ): Promise<DesktopComputerRelayResult<DesktopComputerRelayStatus>>
  updateToken?(
    uid: string,
    token: string,
    apiBase: string
  ): Promise<DesktopComputerRelayResult<DesktopComputerRelayStatus>>
  unlink(): Promise<DesktopComputerRelayResult<DesktopComputerRelayStatus>>
  onStatus(callback: (status: DesktopComputerRelayStatus) => void): () => void
  /** Answers a main-process request for a current ID token. */
  provideToken?(
    requestId: string,
    uid: string,
    token: string,
    apiBase: string
  ): Promise<{ ok: boolean; code?: string }>
  /** Main asks for a current ID token (Video Studio, before cloud calls). */
  onTokenRequest?(callback: (requestId: string) => void): () => void
}

export type DesktopLocalBrowserResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; error?: string }

export type DesktopLocalBrowserWindowState =
  | "normal"
  | "minimized"
  | "fullscreen"

export interface DesktopLocalBrowserWindowBounds {
  left?: number
  top?: number
  width?: number
  height?: number
  windowState?: DesktopLocalBrowserWindowState
}

export interface DesktopLocalBrowserLaunchOptions {
  binaryPath?: string
  appMode?: boolean | string
  initialUrl?: string
  windowBounds?: DesktopLocalBrowserWindowBounds
}

export interface DesktopLocalBrowserWindowBoundsResult {
  windowId: number
  targetId: string
  bounds: DesktopLocalBrowserWindowBounds
}

export interface DesktopLocalBrowserCandidate {
  id: string
  name: string
  binaryPath: string
  isPrimary?: boolean
  isFallback?: boolean
}

export interface DesktopLocalBrowserInstallPrompt {
  required: boolean
  title: string
  message: string
  downloadUrl: string
}

export interface DesktopLocalBrowserDiscovery {
  chromeInstalled: boolean
  recommended: DesktopLocalBrowserCandidate | null
  fallbacks: DesktopLocalBrowserCandidate[]
  all: DesktopLocalBrowserCandidate[]
  installPrompt: DesktopLocalBrowserInstallPrompt
}

export interface DesktopLocalBrowserStatus {
  runtimeKind: "system-chrome-cdp-pipe"
  state: "stopped" | "starting" | "running" | "crashed" | "missing_browser"
  running: boolean
  pid: number | null
  binaryPath: string
  browserName: string
  chromeInstalled: boolean
  fallbackBrowsers: { id: string; name: string; binaryPath: string }[]
  installPrompt: DesktopLocalBrowserInstallPrompt
  profileDir: string
  appMode: boolean
  automationPaused: boolean
  browserControlEnabled?: boolean
  dockEnabled?: boolean
  docked?: boolean
  syncDisclosure: string
  lastExitCode: number | null
  lastExitSignal: string | null
  error: string
}

export type DesktopLocalBrowserDockMode =
  | "idle"
  | "docking"
  | "docked"
  | "undocking"
  | "undocked"
  | "closed_by_user"
  | "error"

export interface DesktopLocalBrowserDockTab {
  targetId: string
  url: string
  title: string
  active: boolean
}

export interface DesktopLocalBrowserDockRect {
  x: number
  y: number
  width: number
  height: number
  zoomFactor?: number
}

export interface DesktopLocalBrowserDockStatus {
  dockEnabled: boolean
  mode: DesktopLocalBrowserDockMode
  docked: boolean
  chromeWindowId: number | null
  contentRect: DesktopLocalBrowserDockRect | null
  lastAppliedBounds: DesktopLocalBrowserWindowBounds | null
  hostMinimized: boolean
  hostFullScreen: boolean
  hostFocused: boolean
  displayId: number | string | null
  scaleFactor: number
  platform: string
  tabs: DesktopLocalBrowserDockTab[]
  activeTargetId: string
  canGoBack: boolean
  canGoForward: boolean
  userClosedAt: number | null
  error: string
}

export interface DesktopLocalBrowserDockOpenOptions {
  initialUrl?: string
  contentRect?: DesktopLocalBrowserDockRect
  binaryPath?: string
}

export interface DesktopBrowserImportCategories {
  cookies: boolean
  bookmarks: boolean
  history: boolean
  passwords: boolean
  extensions: boolean
}

export interface DesktopBrowserImportProfile {
  id: string
  browserId: "chrome" | "brave" | "arc" | "edge" | "safari"
  browserName: string
  keychainService: string
  profileDirName: string
  displayName: string
  email: string
  avatarDataUrl: string | null
  available: DesktopBrowserImportCategories
  requiresFullDiskAccess?: boolean
  /** macOS 27+ is blocking reads until the browser is allowed in Files & Folders. */
  requiresBrowserDataAccess?: boolean
}

export interface DesktopBrowserImportDiscovery {
  supported: boolean
  platform: string
  profiles: DesktopBrowserImportProfile[]
  safariNote: string
  syncDisclosure: string
}

export interface DesktopBrowserImportExtension {
  id: string
  name: string
  version: string
  description: string
  enabled: boolean
  alreadyInstalled: boolean
  storeUrl: string
}

export interface DesktopBrowserImportCounts {
  cookies: {
    imported: number
    skippedExpired: number
    skippedProtected: number
    failed: number
  }
  bookmarks: {
    imported: number
    skippedDuplicates: number
  }
  history: {
    imported: number
    importedVisits: number
    skippedDuplicates: number
  }
  passwords: {
    imported: number
    skippedDuplicates: number
    skippedProtected: number
    failed: number
  }
  extensions: {
    found: number
    alreadyInstalled: number
  }
}

export interface DesktopBrowserImportSourceSummary {
  id: string
  browserId: string
  browserName: string
  profileDirName: string
  displayName: string
}

export interface DesktopBrowserImportProgress {
  phase:
    | "copying"
    | "keychain"
    | "preparing"
    | "bookmarks"
    | "history"
    | "passwords"
    | "extensions"
    | "cookies"
    | "done"
    | string
  percent: number
  detail: string
}

export interface DesktopBrowserImportRequest {
  profileId: string
  consentConfirmed: boolean
  categories: DesktopBrowserImportCategories
}

export interface DesktopBrowserImportResult {
  importedAt: string
  source: DesktopBrowserImportSourceSummary
  categories: string[]
  counts: DesktopBrowserImportCounts
  extensions: DesktopBrowserImportExtension[]
  syncDisclosure: string
}

export interface DesktopBrowserImportStatus {
  hasImportedData: boolean
  lastImportedAt: string | null
  lastSource: DesktopBrowserImportSourceSummary | null
  lastCounts: DesktopBrowserImportCounts | null
  trackedCounts: {
    cookies: number
    bookmarks: number
    historyUrls: number
    passwords: number
    extensions: number
  }
  extensions: DesktopBrowserImportExtension[]
  syncDisclosure: string
}

export interface DesktopBrowserImportClearResult {
  cleared: {
    cookies: number
    bookmarks: number
    historyUrls: number
    passwords: number
    extensions: number
  }
}

export interface DesktopLocalBrowserCompanionStatus {
  hostName: string
  extensionId: string
  extensionIdSource: "published" | "env" | "custom" | "unconfigured"
  publicationPending: boolean
  installed: boolean
  nativeHostRegistered: boolean
  nativeHostManifestPath: string
  allowedOrigins: string[]
  bridgeListening: boolean
  bridgeConnected: boolean
  connectedClients: number
  storeUrl: string
  controlState: "agent" | "human" | "paused"
  agentDriving: boolean
  localStopped: boolean
  browserControlEnabled: boolean
}

export interface DesktopLocalBrowserCompanionControlResult {
  ok: boolean
  controlState?: "agent" | "human" | "paused"
  localStopped?: boolean
  localOnly?: boolean
  code?: string
  error?: string
}

export interface DesktopLocalBrowserLauncherStatus {
  supported: boolean
  platform: string
  bundled: boolean
  installed: boolean
  needsUpdate: boolean
  bundleId: string
  installedPath: string | null
  targetDir: string | null
}

export type DesktopBrowserPermissionMode = "allow" | "ask" | "deny"

export interface DesktopBrowserPermissionSet {
  browsing: DesktopBrowserPermissionMode
  downloads: DesktopBrowserPermissionMode
  uploads: DesktopBrowserPermissionMode
  posting: DesktopBrowserPermissionMode
}

export interface DesktopBrowserSitePermissionRule extends DesktopBrowserPermissionSet {
  pattern: string
}

export interface DesktopBrowserDownloadItem {
  id: string
  filename: string
  path: string
  url: string
  origin: string
  bytes: number
  createdAt: string
}

export interface DesktopBrowserHistoryItem {
  id: string
  url: string
  origin: string
  title: string
  visitedAt: string
}

export interface DesktopLocalBrowserSettings {
  version: number
  engine: "system-chrome" | "ditto-electron"
  webLinkOpenDestination: "ditto" | "system"
  localUrlOpenDestination: "ditto" | "system"
  showFullUrl: boolean
  annotationScreenshots: "always" | "on_demand" | "never"
  downloadLocation: string
  askWhereToSaveDownloads: boolean
  historyAccess: "always_ask" | "allow" | "deny"
  useSiteToolsByDefault: boolean
  developerFullCdp: boolean
  defaultPermissions: DesktopBrowserPermissionSet
  sitePermissions: DesktopBrowserSitePermissionRule[]
  downloadHistory: DesktopBrowserDownloadItem[]
  browsingHistory: DesktopBrowserHistoryItem[]
}

export interface DittoDesktopLocalBrowserAPI {
  setAvailable?(available: boolean): Promise<DesktopLocalBrowserResult<boolean>>
  status(): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserStatus>>
  launcherStatus?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserLauncherStatus>
  >
  installLauncher?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserLauncherStatus>
  >
  uninstallLauncher?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserLauncherStatus>
  >
  setEnabled(
    enabled: boolean
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserStatus>>
  discover(): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDiscovery>>
  launch(
    options?: DesktopLocalBrowserLaunchOptions
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserStatus>>
  relaunch(
    options?: DesktopLocalBrowserLaunchOptions
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserStatus>>
  stopAutomation(
    reason?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserStatus>>
  close(): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserStatus>>
  wipeProfile(): Promise<
    DesktopLocalBrowserResult<{ wiped: boolean; profileDir: string }>
  >
  getWindowBounds(
    targetId?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserWindowBoundsResult>>
  setWindowBounds(
    bounds: DesktopLocalBrowserWindowBounds,
    targetId?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserWindowBoundsResult>>
  setWindowState(
    state: DesktopLocalBrowserWindowState,
    targetId?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserWindowBoundsResult>>
  dockStatus?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>
  >
  setDockEnabled?(
    enabled: boolean
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  dockOpen?(
    options?: DesktopLocalBrowserDockOpenOptions
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  dockUndock?(options?: {
    persistPreference?: boolean
  }): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  dockClose?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>
  >
  dockChatSize?(mini: boolean): Promise<{ ok: boolean }>
  dockSetRect?(
    rect: DesktopLocalBrowserDockRect
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  dockSetInputFocus?(
    suppressed: boolean
  ): Promise<DesktopLocalBrowserResult<{ suppressed: boolean }>>
  dockListTabs?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>
  >
  dockNewTab?(
    url?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  dockActivateTab?(
    targetId: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  dockCloseTab?(
    targetId?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  dockNavigate?(
    url: string,
    targetId?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  dockBack?(
    targetId?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  dockForward?(
    targetId?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  dockReload?(
    targetId?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserDockStatus>>
  discoverImportProfiles?(): Promise<
    DesktopLocalBrowserResult<DesktopBrowserImportDiscovery>
  >
  importStatus?(): Promise<
    DesktopLocalBrowserResult<DesktopBrowserImportStatus>
  >
  runImport?(
    request: DesktopBrowserImportRequest
  ): Promise<DesktopLocalBrowserResult<DesktopBrowserImportResult>>
  clearImportedData?(): Promise<
    DesktopLocalBrowserResult<DesktopBrowserImportClearResult>
  >
  openExtensionInstallPage?(extensionId: string): Promise<
    DesktopLocalBrowserResult<{
      extensionId: string
      storeUrl: string
      targetId: string
    }>
  >
  openFullDiskAccessSettings?(): Promise<
    DesktopLocalBrowserResult<{ opened: boolean }>
  >
  openFilesAndFoldersSettings?(): Promise<
    DesktopLocalBrowserResult<{ opened: boolean }>
  >
  companionStatus?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserCompanionStatus>
  >
  registerCompanionHost?(
    extensionId?: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserCompanionStatus>>
  unregisterCompanionHost?(opts?: {
    clearCustomExtensionId?: boolean
  }): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserCompanionStatus>>
  openCompanionInstallPage?(extensionId?: string): Promise<
    DesktopLocalBrowserResult<{
      extensionId: string
      storeUrl: string
      targetId: string
    }>
  >
  companionTakeOver?(
    reason?: string
  ): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserCompanionControlResult>
  >
  companionHandBack?(
    note?: string
  ): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserCompanionControlResult>
  >
  getSettings?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserSettings>
  >
  updateSettings?(
    patch: Partial<DesktopLocalBrowserSettings>
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserSettings>>
  upsertSitePermission?(
    rule: DesktopBrowserSitePermissionRule
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserSettings>>
  removeSitePermission?(
    pattern: string
  ): Promise<DesktopLocalBrowserResult<DesktopLocalBrowserSettings>>
  clearBrowsingHistory?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserSettings>
  >
  clearDownloadHistory?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserSettings>
  >
  clearBrowsingData?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserSettings>
  >
  pickDownloadDirectory?(): Promise<
    DesktopLocalBrowserResult<DesktopLocalBrowserSettings>
  >
  listExtensions?(): Promise<
    DesktopLocalBrowserResult<
      Array<{
        id: string
        name: string
        version: string
        manifestVersion?: number
        path?: string
      }>
    >
  >
  loadUnpackedExtension?(): Promise<
    DesktopLocalBrowserResult<{
      id: string
      name: string
      version: string
      manifestVersion?: number
      path?: string
      permissions?: string[]
    }>
  >
  installWebStoreExtension?(extensionIdOrUrl: string): Promise<
    DesktopLocalBrowserResult<{
      id: string
      name: string
      version: string
      manifestVersion?: number
      path?: string
    }>
  >
  openChromeWebStore?(
    extensionId?: string
  ): Promise<DesktopLocalBrowserResult<{ opened: boolean; url: string }>>
  removeExtension?(
    extensionId: string
  ): Promise<DesktopLocalBrowserResult<{ removed: boolean; id: string }>>
  listStagedDownloads?(): Promise<
    DesktopLocalBrowserResult<
      Array<{
        id: string
        filename: string
        filePath: string
        sizeBytes: number
        sha256: string
        contentType: string
        sourceUrl: string
        createdAt: string
      }>
    >
  >
  removeStagedDownload?(
    stagedId: string
  ): Promise<DesktopLocalBrowserResult<{ removed: boolean }>>
  listSiteSkills?(): Promise<DesktopLocalBrowserResult<unknown[]>>
  listBrowsingIssues?(): Promise<DesktopLocalBrowserResult<unknown[]>>
  onStatus(callback: (status: DesktopLocalBrowserStatus) => void): () => void
  onImportProgress?(
    callback: (progress: DesktopBrowserImportProgress) => void
  ): () => void
  onCompanionStatus?(
    callback: (status: DesktopLocalBrowserCompanionStatus) => void
  ): () => void
  onDockStatus?(
    callback: (status: DesktopLocalBrowserDockStatus) => void
  ): () => void
  onSettings?(
    callback: (settings: DesktopLocalBrowserSettings) => void
  ): () => void
}

export type DesktopSecurityKeyResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; value?: T }

export interface DesktopSecurityKeyPendingRequest {
  vault?: import("@/lib/sovereign/websitePasskeys").WebsiteRequest["vault"]
  requestId: string
  operation: "get" | "create"
  origin: string
  rpId: string
  rpName?: string
  userName?: string
  crossOrigin: boolean
  userVerification?: string
  requestedAt: number
  phase: "awaiting_approval" | "touch_required" | "pin_required" | "working"
  pinError?: string
}

/**
 * Hardware security key (FIDO2/WebAuthn) passthrough for Ditto's cloud
 * computer browser (desktop/preloadSecurityKeyBridge.ts).
 */
export interface DesktopSecurityKeyBridgeStatus {
  enabled: boolean
  supported: boolean
  platform: string
  state: "unsupported" | "off" | "disconnected" | "connecting" | "connected"
  connected: boolean
  helperAvailable: boolean
  pendingRequest: DesktopSecurityKeyPendingRequest | null
}

export interface DittoDesktopSecurityKeyBridgeAPI {
  completeVault?(
    id: string,
    uid: string,
    answer: Record<string, string | undefined>
  ): Promise<DesktopSecurityKeyResult<DesktopSecurityKeyBridgeStatus>>
  status(): Promise<DesktopSecurityKeyResult<DesktopSecurityKeyBridgeStatus>>
  setEnabled(
    enabled: boolean
  ): Promise<DesktopSecurityKeyResult<DesktopSecurityKeyBridgeStatus>>
  link(
    uid: string,
    token: string,
    apiBase: string
  ): Promise<DesktopSecurityKeyResult<DesktopSecurityKeyBridgeStatus>>
  unlink(): Promise<DesktopSecurityKeyResult<DesktopSecurityKeyBridgeStatus>>
  approveRequest(
    requestId: string,
    options?: { pin?: string }
  ): Promise<DesktopSecurityKeyResult<DesktopSecurityKeyBridgeStatus>>
  denyRequest(
    requestId: string
  ): Promise<DesktopSecurityKeyResult<DesktopSecurityKeyBridgeStatus>>
  onStatus(
    callback: (status: DesktopSecurityKeyBridgeStatus) => void
  ): () => void
}

export type DesktopXLocalAuthErrorCode =
  | "unavailable"
  | "cancelled"
  | "timeout"
  | "not_connected"
  | "disallowed_host"
  | "already_in_progress"
  | "approval_required"
  | "user_presence_unavailable"
  | "user_presence_denied"
  | "stopped"
  | "unauthorized"
  | "failed"

export type DesktopXStorageBackend =
  | "macos_keychain"
  | "windows_dpapi"
  | "linux_secret_service"
  | "unavailable"

export type DesktopXWriteApprovalMode = "always_ask" | "allow_autonomous"

export interface DesktopXLocalPolicy {
  readonly requireUserPresence: boolean
  readonly writeApprovalMode: DesktopXWriteApprovalMode
}

export interface DesktopXLocalAccount {
  readonly id: string
  readonly username: string
  readonly name: string
  readonly profileImageUrl?: string
}

export interface DesktopXLocalStatus {
  readonly connected: boolean
  readonly vaultAvailable: boolean
  readonly storageBackend: DesktopXStorageBackend
  readonly pendingAuth: boolean
  readonly userPresenceSupported: boolean
  readonly account: DesktopXLocalAccount | null
  readonly accounts?: readonly (DesktopXLocalAccount & {
    readonly policy: DesktopXLocalPolicy
  })[]
  readonly connectedAt: string | null
  readonly policy: DesktopXLocalPolicy
}

export interface DesktopXLocalDisconnect {
  readonly disconnected: true
  readonly revokedRemotely: boolean
  readonly revokeErrorCode?: string
}

export type DesktopXLocalResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: DesktopXLocalAuthErrorCode }

export interface DittoDesktopXLocalAuthAPI {
  selectAccount(id: string): Promise<DesktopXLocalResult<DesktopXLocalStatus>>
  status(): Promise<DesktopXLocalResult<DesktopXLocalStatus>>
  connect(): Promise<DesktopXLocalResult<DesktopXLocalStatus>>
  cancel(): Promise<DesktopXLocalResult<boolean>>
  disconnect(
    accountId?: string
  ): Promise<DesktopXLocalResult<DesktopXLocalDisconnect>>
  updatePolicy(patch: {
    accountId?: string
    requireUserPresence?: boolean
    writeApprovalMode?: DesktopXWriteApprovalMode
  }): Promise<DesktopXLocalResult<DesktopXLocalStatus>>
}

export type DesktopXWriteAction =
  | "create_post"
  | "reply_post"
  | "repost"
  | "quote_post"
  | "send_dm"

export type DesktopXReplySettings =
  | "everyone"
  | "mentionedUsers"
  | "following"
  | "subscribers"
  | "verified"

export interface DesktopXWriteRequest {
  readonly senderAccountId?: string
  readonly proposalId?: string
  readonly idempotencyKey?: string
  readonly action: DesktopXWriteAction
  readonly text?: string
  readonly targetPostId?: string
  readonly replySettings?: DesktopXReplySettings
  readonly mediaIds?: readonly string[]
  readonly recipientHandle?: string
  readonly recipientUserId?: string
  readonly dmConversationId?: string
  readonly encryptedDm?: boolean
  readonly localDmPin?: string
}

export interface DesktopXWriteReceipt {
  readonly action: DesktopXWriteAction
  readonly postId?: string
  readonly postUrl?: string
  readonly targetPostId?: string
  readonly reposted?: boolean
  readonly dmEventId?: string
  readonly dmConversationId?: string
  readonly dmContentOmitted?: boolean
}

export type DesktopXWriteProposalOutcome =
  | "pending"
  | "in_flight"
  | "uncertain"
  | "confirmed"

export interface DesktopXWriteProposalStatus {
  readonly proposalId: string
  readonly executed: boolean
  readonly outcome?: DesktopXWriteProposalOutcome
  readonly receipt?: DesktopXWriteReceipt
  readonly executedAt?: string
}

export interface DesktopXWriteCapabilities {
  readonly browserReplySupported?: boolean
  readonly encryptedDmSupported: boolean
}

export interface DittoDesktopXWriteAPI {
  execute(
    request: DesktopXWriteRequest
  ): Promise<
    | { ok: true; value: DesktopXWriteReceipt }
    | { ok: false; code: string; message?: string }
  >
  getProposalStatus?(
    proposalId: string
  ): Promise<
    | { ok: true; status: DesktopXWriteProposalStatus }
    | { ok: false; code: string; message?: string }
  >
  getCapabilities?(): Promise<
    | { ok: true; capabilities: DesktopXWriteCapabilities }
    | { ok: false; code: string }
  >
}

export type DesktopInstagramLocalAuthErrorCode =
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

export type DesktopInstagramStorageBackend =
  | "local_chrome_profile"
  | "unavailable"

export type DesktopInstagramWriteApprovalMode =
  | "always_ask"
  | "allow_autonomous"

export interface DesktopInstagramLocalPolicy {
  readonly requireUserPresence: boolean
  readonly writeApprovalMode: DesktopInstagramWriteApprovalMode
}

export interface DesktopInstagramLocalAccount {
  readonly username: string
  readonly name: string
  readonly profileUrl?: string
}

export interface DesktopInstagramLocalStatus {
  readonly connected: boolean
  readonly browserAvailable: boolean
  readonly storageBackend: DesktopInstagramStorageBackend
  readonly pendingAuth: boolean
  readonly userPresenceSupported: boolean
  readonly account: DesktopInstagramLocalAccount | null
  readonly connectedAt: string | null
  readonly policy: DesktopInstagramLocalPolicy
}

export interface DesktopInstagramLocalDisconnect {
  readonly disconnected: true
  readonly clearedBrowserSession: boolean
}

export type DesktopInstagramLocalResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: DesktopInstagramLocalAuthErrorCode }

export interface DittoDesktopInstagramLocalAuthAPI {
  status(): Promise<DesktopInstagramLocalResult<DesktopInstagramLocalStatus>>
  connect(): Promise<DesktopInstagramLocalResult<DesktopInstagramLocalStatus>>
  cancel(): Promise<DesktopInstagramLocalResult<boolean>>
  openSession(): Promise<DesktopInstagramLocalResult<boolean>>
  disconnect(): Promise<
    DesktopInstagramLocalResult<DesktopInstagramLocalDisconnect>
  >
  updatePolicy(patch: {
    accountId?: string
    requireUserPresence?: boolean
    writeApprovalMode?: DesktopInstagramWriteApprovalMode
  }): Promise<DesktopInstagramLocalResult<DesktopInstagramLocalStatus>>
}

export type DesktopInstagramWriteAction =
  | "create_post"
  | "schedule_post"
  | "cancel_scheduled_post"

export interface DesktopInstagramMediaFileInput {
  readonly filePath: string
  readonly altText?: string
}

export interface DesktopInstagramWriteRequest {
  readonly proposalId?: string
  readonly idempotencyKey?: string
  readonly action: DesktopInstagramWriteAction
  readonly caption?: string
  readonly location?: string
  readonly mediaFiles?: readonly DesktopInstagramMediaFileInput[]
  readonly scheduledFor?: string
  readonly timezone?: string
  readonly scheduledPostId?: string
}

export interface DesktopInstagramWriteReceipt {
  readonly action: DesktopInstagramWriteAction
  readonly postId?: string
  readonly postUrl?: string
  readonly profileUrl?: string
  readonly mediaCount?: number
  readonly isCarousel?: boolean
  readonly scheduledPostId?: string
  readonly scheduledFor?: string
  readonly cancelled?: boolean
  /** Who publishes a scheduled post: Instagram itself, or this computer. */
  readonly heldBy?: "instagram" | "this_computer"
  /** Instagram ignored the schedule and published immediately. */
  readonly publishedNow?: boolean
}

export type DesktopInstagramProposalOutcome =
  | "pending"
  | "in_flight"
  | "uncertain"
  | "confirmed"

export interface DesktopInstagramProposalStatus {
  readonly proposalId: string
  readonly executed: boolean
  readonly outcome?: DesktopInstagramProposalOutcome
  readonly receipt?: DesktopInstagramWriteReceipt
  readonly executedAt?: string
}

export type DesktopInstagramScheduledPostStatus =
  | "scheduled"
  | "publishing"
  | "published"
  | "failed"
  | "uncertain"
  | "cancelled"
  | "missed"
  | "scheduled_on_instagram"

export interface DesktopInstagramScheduledPost {
  readonly id: string
  readonly proposalId: string
  readonly status: DesktopInstagramScheduledPostStatus
  readonly scheduledFor: string
  readonly timezone?: string
  readonly caption: string
  readonly location?: string
  readonly accountUsername?: string
  readonly mediaCount: number
  readonly mediaNames: readonly string[]
  readonly isCarousel: boolean
  readonly createdAt: string
  readonly updatedAt: string
  readonly publishedAt?: string
  readonly postId?: string
  readonly postUrl?: string
  readonly errorMessage?: string
}

export interface DesktopInstagramPickedMediaFile {
  readonly filePath: string
  readonly fileName: string
  readonly mimeType: "image/jpeg" | "image/png" | "image/webp"
  readonly sizeBytes: number
  readonly altText?: string
  readonly artifactId?: string
}

export interface DesktopInstagramStageArtifactMediaItem {
  readonly agentId: string
  readonly artifactId: string
  readonly kg?: string
  readonly name?: string
  readonly altText?: string
}

export interface DesktopInstagramStageArtifactMediaRequest {
  readonly apiBaseUrl: string
  readonly bearerToken: string
  readonly items: readonly DesktopInstagramStageArtifactMediaItem[]
}

export interface DittoDesktopInstagramWriteAPI {
  execute(
    request: DesktopInstagramWriteRequest
  ): Promise<
    | { ok: true; value: DesktopInstagramWriteReceipt }
    | { ok: false; code: string; message?: string }
  >
  getProposalStatus?(
    proposalId: string
  ): Promise<
    | { ok: true; status: DesktopInstagramProposalStatus }
    | { ok: false; code: string; message?: string }
  >
  listScheduled?(): Promise<
    | { ok: true; posts: DesktopInstagramScheduledPost[] }
    | { ok: false; code: string; message?: string }
  >
  cancelScheduled?(
    scheduleId: string
  ): Promise<
    | { ok: true; post: DesktopInstagramScheduledPost }
    | { ok: false; code: string; message?: string }
  >
  publishScheduledNow?(
    scheduleId: string
  ): Promise<
    | { ok: true; post: DesktopInstagramScheduledPost }
    | { ok: false; code: string; message?: string }
  >
  pickMediaFiles?(): Promise<
    | { ok: true; files: DesktopInstagramPickedMediaFile[] }
    | { ok: false; code: string; message?: string }
  >
  stageArtifactMedia?(
    request: DesktopInstagramStageArtifactMediaRequest
  ): Promise<
    | { ok: true; files: DesktopInstagramPickedMediaFile[] }
    | { ok: false; code: string; message?: string }
  >
  setFeatureEnabled?(
    input:
      | boolean
      | {
          readonly enabled: boolean
          readonly apiBaseUrl?: string
          readonly bearerToken?: string
        }
  ): Promise<
    | { ok: true; enabled: boolean }
    | { ok: false; code: string; message?: string }
  >
  onScheduleChange?(
    callback: (posts: DesktopInstagramScheduledPost[]) => void
  ): () => void
}

export interface DittoDesktopAgentTraceBackupResult<T> {
  readonly ok: boolean
  readonly value?: T
  readonly code?:
    | "flag_disabled"
    | "unavailable"
    | "invalid_input"
    | "untrusted_sender"
    | "shutting_down"
    | "failed"
}

export interface DittoDesktopAgentTraceBackupAPI {
  status(options: { flagEnabled: boolean }): Promise<
    DittoDesktopAgentTraceBackupResult<{
      readonly keychainAvailable: boolean
      readonly hasVault: boolean
      readonly adapters: ReadonlyArray<{
        readonly id: string
        readonly displayName: string
      }>
      readonly indexStats: {
        readonly totalRecords: number
        readonly quarantinedRecords: number
        readonly totalRedactedSecrets: number
        readonly byAdapter: Readonly<Record<string, number>>
      } | null
    }>
  >
  discoverAndIndex(options: {
    flagEnabled: boolean
    enabledAdapters?: readonly string[]
  }): Promise<
    DittoDesktopAgentTraceBackupResult<{
      readonly discoveredArtifacts: number
      readonly indexedCount: number
      readonly quarantinedCount: number
      readonly totalRedactedSecrets: number
      readonly countsByCategory: Readonly<Record<string, number>>
      readonly errors?: ReadonlyArray<{
        readonly adapterId: string
        readonly relativeKey: string
        readonly message: string
      }>
    }>
  >
  search(options: {
    flagEnabled: boolean
    query?: string
    adapterId?: string
    limit?: number
  }): Promise<
    DittoDesktopAgentTraceBackupResult<
      ReadonlyArray<{
        readonly recordId: string
        readonly adapterId: string
        readonly sourceRelativeKey: string
        readonly sessionId: string
        readonly role: string
        readonly timestampMs: number
        readonly projectHint?: string
        readonly redactedText: string
        readonly toolNames?: readonly string[]
        readonly secretFindingCount: number
        readonly donationQuarantined: boolean
      }>
    >
  >
  backupNow(options: {
    flagEnabled: boolean
    userId: string
    apiBase: string
    authToken: string
    enabledAdapters?: readonly string[]
    scrubSecretsBeforeBackup?: boolean
  }): Promise<
    DittoDesktopAgentTraceBackupResult<{
      readonly snapshotId: string
      readonly deviceId: string
      readonly artifactCount: number
      readonly totalChunks: number
      readonly uploadedChunks: number
      readonly dedupedChunks: number
      readonly uploadedCiphertextBytes: number
      readonly logicalBytes: number
      readonly scrubbedSecrets: boolean
      readonly secretFindingsCount: number
    }>
  >
  wipeLocal(): Promise<DittoDesktopAgentTraceBackupResult<{ wiped: true }>>
}

declare global {
  interface Window {
    dittoDesktop?: DittoDesktopAPI
  }
}
