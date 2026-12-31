import {
  type BittensorCryptoType,
  type BittensorIdentity,
  type BittensorPendingChallenge,
  createBittensorChallenge,
  createDesktopFreeInferenceSession,
  type DesktopFreeInferenceSession,
  redeemBittensorChallenge,
  verifyBittensorChallenge,
} from "@/api/bittensorAuth"
import { Capacitor } from "@capacitor/core"
import type { User } from "firebase/auth"
import { deleteApp, getApps, initializeApp } from "firebase/app"
import {
  getAuth,
  initializeAuth,
  inMemoryPersistence,
  signInWithCustomToken,
} from "firebase/auth"
import { firebaseConfig, getAPIBaseURL } from "@/firebaseConfig"
import { getDeviceID } from "@/lib/deviceId"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import {
  normalizeSignature,
  sameWalletKey,
  signWithWallet,
  type WalletAccount,
} from "@/lib/bittensorWallet"
import type {
  DittoDesktopLocalWalletAPI,
  DittoDesktopLocalWalletCode,
} from "@/types/desktop"

/**
 * Sign in with Bittensor (DITTO-2803): prove control of a coldkey by signing
 * a one-line challenge, and get a Ditto account with no email and no KYC.
 *
 * Four ways to sign, by surface:
 * - Web and PWA: a Polkadot-compatible browser wallet signs the challenge,
 *   and verify returns a Firebase custom token.
 * - Desktop with btcli: the app shows the `btcli wallet sign` command, the
 *   person pastes the signature, and verify returns the token. The desktop
 *   app never reads wallet files.
 * - Desktop without btcli (or by choice): the app creates the challenge with
 *   a PKCE code challenge, opens the web approval page in the system browser
 *   (where the wallet extension lives), and polls redeem with its verifier.
 *   The custom token never travels through the browser or a loopback port.
 * - Native iOS and Android (gated by `sign_in_with_bittensor_mobile`): reuses
 *   the same PKCE challenge/redeem flow. Opens `/oauth/bittensor?c=<id>&client=mobile`
 *   in SubWallet's built-in dApp browser (via Universal Link) or the system
 *   browser (with a copyable link for Nova Wallet or another device), and
 *   redeems immediately on app return / deep-link callback.
 */

export const BITTENSOR_SIGN_IN_FLAG = "sign_in_with_bittensor"

/** Global flag gating native iOS/Android Sign in with TAO on top of BITTENSOR_SIGN_IN_FLAG. */
export const BITTENSOR_MOBILE_SIGN_IN_FLAG = "sign_in_with_bittensor_mobile"

/** Browser approval page; `/oauth/` is left to the network by every service worker. */
export const BITTENSOR_APPROVE_PATH = "/oauth/bittensor"

/**
 * SubWallet Mobile's Universal Link for opening a URL in its built-in dApp
 * browser (`window.injectedWeb3["subwallet-js"]`). Works for arbitrary HTTPS
 * URLs without catalog registration; falls back cleanly in Safari/Chrome when
 * SubWallet is not installed.
 */
export const SUBWALLET_DAPP_BROWSER_BASE =
  "https://mobile.subwallet.app/browser"

/** Native callback URL returned from `/oauth/bittensor` to bring Ditto to the foreground. */
export const BITTENSOR_NATIVE_CALLBACK_SCHEME = "ai.omniaura.ditto"
export const BITTENSOR_NATIVE_CALLBACK_HOST = "bittensor"
export const BITTENSOR_NATIVE_CALLBACK_PATH = "/callback"

/** How often the desktop or mobile app asks whether the browser approved. */
export const REDEEM_POLL_INTERVAL_MS = 2000

const HOSTED_APP_ORIGIN = "https://app.heyditto.ai"
const STAGING_APP_ORIGIN = "https://staging-app.heyditto.ai"
const NATIVE_PENDING_APPROVAL_KEY = "ditto:bittensor-mobile-approval"
const CHALLENGE_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Wallet sign-in is supported on web, PWA, desktop and native iOS/Android.
 * Native store builds stay dark unless the backend enables both
 * `sign_in_with_bittensor` and `sign_in_with_bittensor_mobile`.
 */
export function bittensorSignInSurface(): boolean {
  return true
}

export type WalletSignInResult = { customToken: string; newAccount: boolean }

function sessionFrom(result: {
  customToken?: string
  newAccount?: boolean
}): WalletSignInResult {
  if (!result.customToken) {
    throw Object.assign(new Error("wallet sign-in returned no session"), {
      code: "bittensor_failed",
    })
  }
  return { customToken: result.customToken, newAccount: !!result.newAccount }
}

/** Web/PWA: challenge → wallet signRaw → verify. */
export async function signInWithBrowserWallet(
  account: WalletAccount
): Promise<WalletSignInResult> {
  const challenge = await createBittensorChallenge({
    address: account.address,
    cryptoType: account.cryptoType,
    purpose: "sign-in",
  })
  const signature = await signWithWallet(account, challenge.message)
  return sessionFrom(
    await verifyBittensorChallenge({
      challengeId: challenge.challengeId,
      signature,
    })
  )
}

/**
 * Desktop instant start (DITTO-3077): the key the desktop app keeps on this
 * computer. Null on the web, in the native apps and in desktop shells that
 * predate it.
 */
export function desktopLocalWallet(): DittoDesktopLocalWalletAPI | null {
  if (typeof window === "undefined" || Capacitor.isNativePlatform()) return null
  const wallet = window.dittoDesktop?.bittensor?.localWallet
  return wallet &&
    typeof wallet.status === "function" &&
    typeof wallet.address === "function" &&
    typeof wallet.signChallenge === "function"
    ? wallet
    : null
}

export type DesktopWalletStatus = {
  /** The desktop can seal a key in the OS keychain. */
  available: boolean
  /** A key was already created on this computer. */
  hasWallet: boolean
  /** This launch is the desktop app's first on this computer. */
  freshInstall: boolean
}

/**
 * Null where there is no desktop key, or the shell did not answer: it threw,
 * or answered something that is not a status (an older or broken shell).
 */
export async function desktopLocalWalletStatus(): Promise<DesktopWalletStatus | null> {
  const wallet = desktopLocalWallet()
  if (!wallet) return null
  try {
    const status: unknown = await wallet.status()
    if (
      !status ||
      typeof status !== "object" ||
      typeof (status as { available?: unknown }).available !== "boolean"
    )
      return null
    const answer = status as Partial<DesktopWalletStatus>
    return {
      available: answer.available === true,
      hasWallet: answer.hasWallet === true,
      freshInstall: answer.freshInstall === true,
    }
  } catch {
    return null
  }
}

/** The desktop's key could not create, find or sign. */
export class DesktopWalletError extends Error {
  readonly code: string
  constructor(readonly reason: DittoDesktopLocalWalletCode | "absent") {
    super(`desktop wallet: ${reason}`)
    this.name = "DesktopWalletError"
    this.code =
      reason === "unavailable" || reason === "absent"
        ? "bittensor_device_wallet_unavailable"
        : "bittensor_device_wallet_failed"
  }
}

export class DesktopWalletCancelledError extends Error {
  constructor() {
    super("desktop instant start cancelled")
    this.name = "DesktopWalletCancelledError"
  }
}

/**
 * Desktop instant start: the desktop's key (created on first use) asks for
 * a sign-in challenge, signs it in the main process, and verify answers with
 * a custom token, creating a wallet-only account the first time. Stops
 * before each next request once `signal` aborts, and never hands back a
 * session after it.
 */
export async function signInWithDesktopWallet(
  options: { signal?: AbortSignal } = {}
): Promise<WalletSignInResult> {
  const stopIfCancelled = () => {
    if (options.signal?.aborted) throw new DesktopWalletCancelledError()
  }
  const wallet = desktopLocalWallet()
  if (!wallet) throw new DesktopWalletError("absent")
  const address = await wallet.address()
  if (!address.ok) throw new DesktopWalletError(address.code)
  stopIfCancelled()
  const challenge = await createBittensorChallenge({
    address: address.value,
    cryptoType: "ed25519",
    purpose: "sign-in",
  })
  stopIfCancelled()
  const signature = await wallet.signChallenge(challenge.message)
  if (!signature.ok) throw new DesktopWalletError(signature.code)
  stopIfCancelled()
  const deviceFingerprint = getDeviceID()
  const session = sessionFrom(
    await verifyBittensorChallenge({
      challengeId: challenge.challengeId,
      signature: signature.value,
      ...(deviceFingerprint ? { deviceFingerprint } : {}),
    })
  )
  stopIfCancelled()
  return session
}

const DESKTOP_TRIAL_AUTH_APP_NAME = "ditto-desktop-free-trial"
let inFlightTrialProvision: Promise<DesktopFreeInferenceSession> | null = null

async function getDesktopTrialAuth() {
  const existing = getApps().find((a) => a.name === DESKTOP_TRIAL_AUTH_APP_NAME)
  if (existing) return getAuth(existing)
  const created = initializeApp(firebaseConfig, DESKTOP_TRIAL_AUTH_APP_NAME)
  try {
    return initializeAuth(created, {
      persistence: inMemoryPersistence,
    })
  } catch (err) {
    await deleteApp(created).catch(() => undefined)
    throw err
  }
}

/**
 * Silently provisions a short-lived Ditto Router session key using the
 * computer's safeStorage-sealed ed25519 Bittensor wallet without signing the
 * main app UI into Ditto Cloud. Used only when the user chats on the $1 free
 * trial fallback in local-first Desktop mode.
 */
export async function provisionDesktopFreeTrialSession(
  options: { signal?: AbortSignal } = {}
): Promise<DesktopFreeInferenceSession> {
  if (options.signal?.aborted) throw new DesktopWalletCancelledError()
  let run = inFlightTrialProvision
  if (!run) {
    // Share the provisioning work across concurrent callers without tying the
    // shared request to any single caller's abort signal.
    run = (async () => {
      const walletSession = await signInWithDesktopWallet()
      const trialAuth = await getDesktopTrialAuth()
      try {
        const credential = await signInWithCustomToken(
          trialAuth,
          walletSession.customToken
        )
        const idToken = await credential.user.getIdToken()
        return await createDesktopFreeInferenceSession(idToken)
      } finally {
        await trialAuth.signOut().catch(() => undefined)
      }
    })()
    inFlightTrialProvision = run
    void run
      .catch(() => undefined)
      .finally(() => {
        if (inFlightTrialProvision === run) inFlightTrialProvision = null
      })
  }
  const signal = options.signal
  if (!signal) return run
  return await new Promise<DesktopFreeInferenceSession>((resolve, reject) => {
    const onAbort = () => reject(new DesktopWalletCancelledError())
    if (signal.aborted) {
      onAbort()
      return
    }
    signal.addEventListener("abort", onAbort, { once: true })
    run.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (err) => {
        signal.removeEventListener("abort", onAbort)
        reject(err)
      }
    )
  })
}

/** Settings: link a browser-wallet coldkey to the signed-in account. */
export async function linkBrowserWallet(
  account: WalletAccount,
  user?: User,
  passkeyProof?: string
): Promise<BittensorIdentity | undefined> {
  const challenge = await createBittensorChallenge(
    {
      address: account.address,
      cryptoType: account.cryptoType,
      purpose: "link",
    },
    user,
    passkeyProof
  )
  const signature = await signWithWallet(account, challenge.message)
  const result = await verifyBittensorChallenge(
    { challengeId: challenge.challengeId, signature },
    { purpose: "link", user }
  )
  return result.identity
}

/**
 * The shell the btcli command is written for: Command Prompt on a Windows
 * desktop, a POSIX shell (Terminal, bash, zsh) everywhere else.
 */
export type BtcliShell = "posix" | "cmd"

export function btcliShell(): BtcliShell {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform
  return /^win/i.test(platform ?? "") ? "cmd" : "posix"
}

/**
 * Quotes one argument for a POSIX shell. The challenge is one line of plain
 * text, but it is still quoted so a stray apostrophe cannot end the string.
 */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

/**
 * Quotes one argument for Windows Command Prompt, where single quotes are
 * ordinary characters. Inside double quotes cmd.exe passes spaces, `|`, `&`,
 * `<`, `>` and `^` through, so the challenge's `|` separators stay in the one
 * argument btcli (a Python program) receives. A quote is doubled, which keeps
 * cmd.exe inside the quoted text and which Python reads as one literal quote;
 * `%`, which cmd.exe expands even inside quotes, is escaped outside them; and
 * backslashes before any quote this adds are doubled for Python's parser.
 */
export function cmdQuote(value: string): string {
  const quoted = value
    .replace(/(\\*)"/g, '$1$1""')
    .replace(/(\\*)%/g, '$1$1"^%"')
    .replace(/(\\+)$/, "$1$1")
  return `"${quoted}"`
}

/** The exact command shown for signing a challenge with btcli's coldkey. */
export function btcliSignCommand(
  message: string,
  shell: BtcliShell = btcliShell()
): string {
  const quoted = shell === "cmd" ? cmdQuote(message) : shellQuote(message)
  return `btcli wallet sign --message ${quoted}`
}

/**
 * Finds the signature in whatever the person pasted: btcli's whole output,
 * a bare hex string, or one with 0x. Null when there is no 64-byte signature.
 */
export function parsePastedSignature(text: string): string | null {
  const direct = normalizeSignature(text)
  if (direct) return direct
  const match = text.match(/(?:0x)?[0-9a-fA-F]{128,130}/)
  return match ? normalizeSignature(match[0]) : null
}

export type PastedSignatureFlow = {
  challengeId: string
  message: string
  expiresAt: string
  /** The shell `command` is written for, so the screen can name it. */
  shell: BtcliShell
  command: string
  /** Link: the account it was started for, so it also ends there. */
  user?: User
}

/** Desktop btcli: the challenge whose line the person signs. */
export async function startPastedSignatureSignIn(input: {
  address: string
  cryptoType?: BittensorCryptoType
  purpose?: "sign-in" | "link"
  shell?: BtcliShell
  /** Link: the account to act for. */
  user?: User
  passkeyProof?: string
}): Promise<PastedSignatureFlow> {
  const challenge = await createBittensorChallenge(
    {
      address: input.address.trim(),
      cryptoType: input.cryptoType ?? "sr25519",
      purpose: input.purpose ?? "sign-in",
    },
    input.user,
    input.passkeyProof
  )
  const shell = input.shell ?? btcliShell()
  return {
    ...challenge,
    user: input.user,
    shell,
    command: btcliSignCommand(challenge.message, shell),
  }
}

export class PastedSignatureError extends Error {
  readonly code = "bittensor_signature_unreadable"
  constructor() {
    super("pasted text holds no 64-byte signature")
    this.name = "PastedSignatureError"
  }
}

export async function finishPastedSignatureSignIn(
  challengeId: string,
  pasted: string
): Promise<WalletSignInResult> {
  const signature = parsePastedSignature(pasted)
  if (!signature) throw new PastedSignatureError()
  return sessionFrom(await verifyBittensorChallenge({ challengeId, signature }))
}

/**
 * Links the key that signed with btcli: a sign-in coldkey ("link") or a
 * Pay with TAO payment hotkey ("link-deposit-key").
 */
export async function finishPastedSignatureLink(
  challengeId: string,
  pasted: string,
  purpose: "link" | "link-deposit-key" = "link",
  user?: User
): Promise<BittensorIdentity | undefined> {
  const signature = parsePastedSignature(pasted)
  if (!signature) throw new PastedSignatureError()
  const result = await verifyBittensorChallenge(
    { challengeId, signature },
    { purpose, user }
  )
  return result.identity
}

function base64url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "")
}

/**
 * An RFC 7636 S256 pair. The verifier stays in this window; only its hash
 * goes to the server with the challenge.
 */
export async function createPkcePair(): Promise<{
  verifier: string
  codeChallenge: string
}> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier)
  )
  return { verifier, codeChallenge: base64url(new Uint8Array(digest)) }
}

export type ApprovalClient = "desktop" | "mobile"

/**
 * Resolves the hosted web app origin (and optional preview `apiBase`) for the
 * `/oauth/bittensor` approval page. Native Capacitor WebViews run on
 * `capacitor://localhost` or `https://localhost`, which external browsers and
 * wallet apps cannot open, so native builds map their configured API host to
 * the matching hosted web origin.
 */
export function bittensorApprovalTarget(apiBaseURL = getAPIBaseURL()): {
  origin: string
  apiBase?: string
} {
  if (!Capacitor.isNativePlatform()) {
    const origin =
      typeof window !== "undefined" &&
      /^https?:\/\//i.test(window.location.origin)
        ? window.location.origin
        : HOSTED_APP_ORIGIN
    return { origin }
  }
  try {
    const parsed = new URL(apiBaseURL)
    const host = parsed.hostname.toLowerCase()
    const pr = host.match(/^pr-([1-9]\d*)-api\.heyditto\.ai$/)
    if (pr) {
      return { origin: `https://pr-${pr[1]}-app.heyditto.ai` }
    }
    const preview = host.match(/^(be|br)-([1-9]\d*)-api\.heyditto\.ai$/)
    if (preview) {
      const [, kind, number] = preview
      return {
        origin: STAGING_APP_ORIGIN,
        apiBase: `https://${kind}-${number}-api.heyditto.ai`,
      }
    }
    if (host === "staging-api.heyditto.ai") {
      return { origin: STAGING_APP_ORIGIN }
    }
  } catch {
    // Fall back to production hosted origin.
  }
  return { origin: HOSTED_APP_ORIGIN }
}

export function approvalURL(
  origin: string,
  challengeId: string,
  options: { client?: ApprovalClient; apiBase?: string } = {}
): string {
  const url = new URL(BITTENSOR_APPROVE_PATH, origin)
  url.searchParams.set("c", challengeId)
  if (options.client === "mobile") {
    url.searchParams.set("client", "mobile")
  }
  if (options.apiBase) {
    url.searchParams.set("apiBase", options.apiBase)
  }
  return url.toString()
}

/**
 * Wraps a Ditto approval URL in SubWallet Mobile's Universal Link so tapping it
 * opens the page directly inside SubWallet's dApp browser.
 */
export function subWalletApprovalURL(approvalUrl: string): string {
  const url = new URL(SUBWALLET_DAPP_BROWSER_BASE)
  url.searchParams.set("url", approvalUrl)
  return url.toString()
}

/**
 * Custom-scheme callback that brings the native Ditto app back to the
 * foreground after `/oauth/bittensor` approves the challenge. Carries only the
 * challenge id (never a custom token or PKCE verifier).
 */
export function bittensorNativeCallbackURL(challengeId: string): string {
  const url = new URL(
    `${BITTENSOR_NATIVE_CALLBACK_SCHEME}://${BITTENSOR_NATIVE_CALLBACK_HOST}${BITTENSOR_NATIVE_CALLBACK_PATH}`
  )
  url.searchParams.set("c", challengeId)
  return url.toString()
}

/** Parses a native `ai.omniaura.ditto://bittensor/callback?c=<uuid>` return URL. */
export function parseBittensorNativeCallbackURL(
  rawURL: string
): { challengeId: string } | null {
  try {
    const url = new URL(rawURL)
    if (
      url.protocol !== `${BITTENSOR_NATIVE_CALLBACK_SCHEME}:` ||
      url.hostname !== BITTENSOR_NATIVE_CALLBACK_HOST ||
      url.pathname !== BITTENSOR_NATIVE_CALLBACK_PATH
    ) {
      return null
    }
    const challengeId = url.searchParams.get("c")?.trim() ?? ""
    if (!CHALLENGE_UUID_PATTERN.test(challengeId)) return null
    return { challengeId }
  } catch {
    return null
  }
}

export type PendingMobileApproval = {
  challengeId: string
  verifier: string
  expiresAt: string
  address: string
  url: string
}

/**
 * Persists an in-flight mobile PKCE approval inside the native app's private
 * WebView storage so switching to a wallet app (and even OS background
 * reclamation) still completes sign-in on return. Cleared on redeem, cancel,
 * or expiry.
 */
export function savePendingMobileApproval(
  pending: PendingMobileApproval
): void {
  try {
    localStorage.setItem(NATIVE_PENDING_APPROVAL_KEY, JSON.stringify(pending))
  } catch {
    // Storage unavailable; in-memory polling still covers normal app switches.
  }
}

/** Reads an unexpired pending mobile approval, discarding stale or malformed state. */
export function readPendingMobileApproval(
  now: () => number = Date.now,
  graceMs = 15_000
): PendingMobileApproval | null {
  try {
    const raw = localStorage.getItem(NATIVE_PENDING_APPROVAL_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object") {
      localStorage.removeItem(NATIVE_PENDING_APPROVAL_KEY)
      return null
    }
    const candidate = parsed as Partial<PendingMobileApproval>
    const expires =
      typeof candidate.expiresAt === "string"
        ? Date.parse(candidate.expiresAt)
        : Number.NaN
    if (
      typeof candidate.challengeId !== "string" ||
      !CHALLENGE_UUID_PATTERN.test(candidate.challengeId) ||
      typeof candidate.verifier !== "string" ||
      candidate.verifier.length < 43 ||
      typeof candidate.address !== "string" ||
      !candidate.address.trim() ||
      typeof candidate.url !== "string" ||
      !Number.isFinite(expires) ||
      expires + graceMs <= now()
    ) {
      localStorage.removeItem(NATIVE_PENDING_APPROVAL_KEY)
      return null
    }
    return {
      challengeId: candidate.challengeId,
      verifier: candidate.verifier,
      expiresAt: candidate.expiresAt!,
      address: candidate.address,
      url: candidate.url,
    }
  } catch {
    return null
  }
}

/** Clears the stored mobile PKCE approval (optionally only if its id matches). */
export function clearPendingMobileApproval(challengeId?: string): void {
  try {
    if (challengeId) {
      const raw = localStorage.getItem(NATIVE_PENDING_APPROVAL_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as { challengeId?: unknown }
      if (parsed?.challengeId !== challengeId) return
    }
    localStorage.removeItem(NATIVE_PENDING_APPROVAL_KEY)
  } catch {
    // Ignore storage failures during cleanup.
  }
}

export type BrowserApprovalFlow = PastedSignatureFlow & {
  verifier: string
  url: string
}

/** Desktop or mobile: a sign-in challenge the browser/wallet approval page will sign. */
export async function startBrowserApproval(input: {
  address: string
  origin: string
  cryptoType?: BittensorCryptoType
  client?: ApprovalClient
  apiBase?: string
}): Promise<BrowserApprovalFlow> {
  const { verifier, codeChallenge } = await createPkcePair()
  const challenge = await createBittensorChallenge({
    address: input.address.trim(),
    cryptoType: input.cryptoType ?? "sr25519",
    purpose: "sign-in",
    codeChallenge,
  })
  const shell = btcliShell()
  return {
    ...challenge,
    shell,
    command: btcliSignCommand(challenge.message, shell),
    verifier,
    url: approvalURL(input.origin, challenge.challengeId, {
      client: input.client,
      apiBase: input.apiBase,
    }),
  }
}

/**
 * Redeem answers 410 `bittensor_redeem_invalid` until the browser's verify
 * has landed, and the same once it never will. So keep asking while the
 * request is unexpired, and also through blips the next poll can outlive:
 * offline, rate limiting, a server error.
 */
function keepPolling(error: unknown): boolean {
  const code = getErrorCode(error)
  if (code === "bittensor_redeem_invalid") return true
  if (code === "bittensor_rate_limited") return true
  const status = getErrorStatus(error)
  return status === undefined || status === 429 || status >= 500
}

export class RedeemTimeoutError extends Error {
  readonly code = "bittensor_approval_timeout"
  constructor() {
    super("browser approval did not arrive before the request expired")
    this.name = "RedeemTimeoutError"
  }
}

export class RedeemCancelledError extends Error {
  constructor() {
    super("browser approval cancelled")
    this.name = "RedeemCancelledError"
  }
}

export type PollRedeemOptions = {
  challengeId: string
  verifier: string
  expiresAt: string
  signal?: AbortSignal
  intervalMs?: number
  /**
   * Verify may land right at expiry; redeem stays open for minutes after it,
   * so poll a little past the challenge's own deadline.
   */
  graceMs?: number
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /**
   * Optional wake hook (e.g. Capacitor appStateChange / appUrlOpen). Calling
   * the provided `onWake` resolves the current sleep early so redeem fires
   * immediately when the user switches back from a wallet app.
   */
  wake?: (onWake: () => void) => () => void
  redeem?: typeof redeemBittensorChallenge
}

const abortableSleep = (
  ms: number,
  signal?: AbortSignal,
  registerWake?: (fn: (() => void) | null) => void
) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new RedeemCancelledError())
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
      registerWake?.(null)
      resolve()
    }
    const onAbort = () => {
      clearTimeout(timer)
      registerWake?.(null)
      reject(new RedeemCancelledError())
    }
    const timer = setTimeout(finish, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
    registerWake?.(finish)
  })

/** Desktop or mobile: poll redeem about every 2 s (or immediately on wake) until it succeeds or expires. */
export async function pollRedeem(
  options: PollRedeemOptions
): Promise<WalletSignInResult> {
  const now = options.now ?? Date.now
  const customSleep = options.sleep
  const redeem = options.redeem ?? redeemBittensorChallenge
  const interval = options.intervalMs ?? REDEEM_POLL_INTERVAL_MS
  const expires = Date.parse(options.expiresAt)
  const deadline =
    (Number.isFinite(expires) ? expires : now() + 5 * 60_000) +
    (options.graceMs ?? 15_000)
  let wakeCurrentSleep: (() => void) | null = null
  let pendingWake = false
  const stopWake = options.wake?.(() => {
    if (wakeCurrentSleep) {
      wakeCurrentSleep()
    } else {
      pendingWake = true
    }
  })
  try {
    for (;;) {
      if (options.signal?.aborted) throw new RedeemCancelledError()
      pendingWake = false
      try {
        const session = await redeem({
          challengeId: options.challengeId,
          verifier: options.verifier,
        })
        return {
          customToken: session.customToken,
          newAccount: session.newAccount === true,
        }
      } catch (error) {
        if (options.signal?.aborted) throw new RedeemCancelledError()
        if (!keepPolling(error)) throw error
      }
      if (pendingWake) {
        if (now() > deadline) throw new RedeemTimeoutError()
        continue
      }
      if (now() + interval > deadline) throw new RedeemTimeoutError()
      if (customSleep) {
        await customSleep(interval, options.signal)
      } else {
        await abortableSleep(interval, options.signal, (fn) => {
          wakeCurrentSleep = fn
        })
      }
    }
  } finally {
    wakeCurrentSleep = null
    stopWake?.()
  }
}

/**
 * Six digits derived from the challenge id, shown by the desktop app and by
 * the browser approval page. The page asks the person to match them before
 * offering to sign, like the pairing code of desktop social sign-in, so an
 * approval link sent by someone else is easier to recognise.
 */
export function approvalCode(challengeId: string): string {
  const hex = challengeId.replaceAll("-", "").slice(0, 8)
  const value = Number.parseInt(hex, 16)
  return Number.isFinite(value)
    ? String(value % 1_000_000).padStart(6, "0")
    : "000000"
}

/** Whether this desktop shell found btcli. False on the web and older shells. */
export async function desktopBtcliAvailable(): Promise<boolean> {
  const probe = window.dittoDesktop?.bittensor?.btcliAvailable
  if (typeof probe !== "function") return false
  try {
    return (await probe()) === true
  } catch {
    return false
  }
}

/**
 * The browser approval page: the wallet account holding the coldkey the
 * desktop app asked about, with the key type the challenge was made for.
 * Never another key type: verify checks the signature against the type the
 * challenge was created with, so that signature could only be refused.
 */
export function accountForChallenge(
  accounts: WalletAccount[],
  challenge: Pick<BittensorPendingChallenge, "address" | "cryptoType">
): WalletAccount | undefined {
  return accounts.find(
    (account) =>
      account.cryptoType === challenge.cryptoType &&
      sameWalletKey(account.address, challenge.address)
  )
}

/**
 * When the wallet holds the requested coldkey only as another key type, that
 * type, so the page can say so instead of "your wallet doesn't have it".
 */
export function walletKeyTypeMismatch(
  accounts: WalletAccount[],
  challenge: Pick<BittensorPendingChallenge, "address" | "cryptoType">
): WalletAccount["cryptoType"] | undefined {
  if (accountForChallenge(accounts, challenge)) return undefined
  return accounts.find((account) =>
    sameWalletKey(account.address, challenge.address)
  )?.cryptoType
}

/**
 * The browser approval page signs the desktop app's challenge and verifies
 * it. The answer is `redeemRequired`; this browser is never signed in, and a
 * session token is never read here even if one came back.
 */
export async function approveDesktopChallenge(
  challenge: Pick<
    BittensorPendingChallenge,
    "challengeId" | "message" | "address" | "cryptoType"
  >,
  account: WalletAccount
): Promise<{ redeemRequired: boolean }> {
  if (
    account.cryptoType !== challenge.cryptoType ||
    !sameWalletKey(account.address, challenge.address)
  ) {
    throw Object.assign(new Error("wallet account is not the requested key"), {
      code: "bittensor_signature_invalid",
    })
  }
  const signature = await signWithWallet(account, challenge.message)
  const result = await verifyBittensorChallenge({
    challengeId: challenge.challengeId,
    signature,
  })
  return { redeemRequired: result.redeemRequired === true }
}
