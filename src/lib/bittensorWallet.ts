/**
 * Substrate / Bittensor browser wallets for Sign in with TAO (DITTO-2803):
 * Taostats, Talisman, SubWallet, Polkadot.js, Nova, Fearless, Enkrypt,
 * PolkaGate, and any other Substrate wallet extension that injects itself into
 * `window.injectedWeb3`.
 *
 * This speaks the injected-web3 interface directly rather than loading
 * `@polkadot/extension-dapp`. Sign-in needs two calls, `enable(origin)` and
 * `signer.signRaw` over raw bytes, so the library's keyring, WASM crypto and
 * chain metadata would be dead weight in the bundle. Pay with TAO also needs
 * the extension's `signer.signPayload` for one transaction; that signer is
 * handed to `@polkadot/api`, which only the payment card loads, lazily.
 * Nothing here reads, stores or exports a key: the extension signs and hands
 * back a signature.
 */

export type WalletCryptoType = "sr25519" | "ed25519"

export type InjectedWalletInfo = {
  /** The `window.injectedWeb3` key, e.g. "taostats", "talisman", "subwallet-js". */
  source: string
  /** Friendly display name shown in the UI. */
  name: string
}

export type WalletAccount = {
  address: string
  /** The name the person gave the account in their wallet. */
  name: string
  /** The injectedWeb3 key of the extension holding it, e.g. "taostats". */
  source: string
  cryptoType: WalletCryptoType
}

type InjectedAccount = {
  address: string
  name?: string
  type?: string
  genesisHash?: string | null
}

type SignRawPayload = { address: string; data: string; type: "bytes" }

/**
 * The extrinsic payload `@polkadot/api` asks a signer to sign
 * (SignerPayloadJSON). Typed loosely here so this module does not import the
 * library; the payment adapter passes it through untouched.
 */
export type WalletSignerPayload = { address: string } & Record<string, unknown>

export type WalletSignerResult = {
  id: number
  signature: string
  signedTransaction?: string
}

/** What `@polkadot/api` calls to sign a transaction with an extension. */
export type WalletTransactionSigner = {
  signPayload(payload: WalletSignerPayload): Promise<WalletSignerResult>
}

type Injected = {
  accounts: { get(anyType?: boolean): Promise<InjectedAccount[]> }
  /** Some extensions list accounts but inject no signer at all. */
  signer?: {
    signRaw?(
      payload: SignRawPayload
    ): Promise<{ id?: number; signature: string }>
    signPayload?(payload: WalletSignerPayload): Promise<{
      id?: number
      signature: string
      signedTransaction?: string
    }>
  }
}

type InjectedExtension = {
  enable?: (origin: string) => Promise<Injected>
  version?: string
}

declare global {
  interface Window {
    injectedWeb3?: Record<string, InjectedExtension>
  }
}

export type WalletErrorKind =
  /** No Polkadot-compatible wallet extension in this browser. */
  | "no_extension"
  /** Extensions exist but expose no sr25519/ed25519 account to this site. */
  | "no_accounts"
  /** The person declined the connection or the signature. */
  | "rejected"
  /** The extension threw an unexpected runtime error while connecting. */
  | "connect_failed"
  /** The extension cannot sign raw messages. */
  | "unsupported"
  /** The extension returned something that is not a signature. */
  | "bad_signature"

/**
 * A wallet-side failure. `code` is what the app's error classifier reads, so
 * these get fixed copy like any backend refusal (see bittensorRefusal).
 */
export class WalletError extends Error {
  readonly code: string
  constructor(readonly kind: WalletErrorKind) {
    super(`wallet: ${kind}`)
    this.name = "WalletError"
    this.code = `bittensor_wallet_${kind}`
  }
}

/** The name wallets show when they ask the person to approve this site. */
export const WALLET_APP_NAME = "Ditto"

const enabled = new Map<string, Injected>()

function injectedWeb3(): Record<string, InjectedExtension> {
  return (typeof window !== "undefined" && window.injectedWeb3) || {}
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const KNOWN_WALLET_NAMES: Record<string, string> = {
  "crucible-wallet": "Crucible",
  crucible: "Crucible",
  taostats: "Taostats",
  "crucible-wallet": "Crucible",
  "bittensor-wallet": "Bittensor Wallet",
  bittensor: "Bittensor Wallet",
  talisman: "Talisman",
  "subwallet-js": "SubWallet",
  subwallet: "SubWallet",
  "polkadot-js": "Polkadot.js",
  nova: "Nova Wallet",
  "fearless-wallet": "Fearless Wallet",
  enkrypt: "Enkrypt",
  polkagate: "PolkaGate",
}

const KNOWN_WALLET_ORDER = [
  "crucible-wallet",
  "crucible",
  "taostats",
  "crucible-wallet",
  "bittensor-wallet",
  "bittensor",
  "talisman",
  "subwallet-js",
  "subwallet",
  "polkadot-js",
  "nova",
  "fearless-wallet",
  "enkrypt",
  "polkagate",
]

/** Friendly label for an `injectedWeb3` extension key. */
export function walletDisplayName(source: string): string {
  const lower = source.toLowerCase()
  if (Object.hasOwn(KNOWN_WALLET_NAMES, lower)) {
    return KNOWN_WALLET_NAMES[lower]!
  }
  if (lower.startsWith("crucible")) return "Crucible"
  if (lower.startsWith("taostats")) return "Taostats"
  return source
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function walletSortRank(source: string): number {
  const lower = source.toLowerCase()
  if (lower.startsWith("crucible")) return 0
  if (lower.startsWith("taostats")) return 1
  const idx = KNOWN_WALLET_ORDER.indexOf(lower)
  return idx >= 0 ? idx : KNOWN_WALLET_ORDER.length
}

/**
 * Passively lists Substrate wallet extensions currently injected into
 * `window.injectedWeb3`. Never calls `enable()`, so no wallet popup opens.
 */
export function listInjectedWallets(): InjectedWalletInfo[] {
  const registry = injectedWeb3()
  const sources = Object.keys(registry).filter(
    (key) => typeof registry[key]?.enable === "function"
  )
  sources.sort((a, b) => walletSortRank(a) - walletSortRank(b))
  return sources.map((source) => ({
    source,
    name: walletDisplayName(source),
  }))
}

const DEFAULT_DETECTION_DELAYS_MS = [100, 300, 700, 1500, 2500]
const DEFAULT_POLL_INTERVAL_MS = 1000

/**
 * Passively watches `window.injectedWeb3` for Substrate wallet extensions,
 * catching extensions that inject asynchronously after initial script load.
 * Never calls `enable()`. Returns a cleanup function.
 */
export function watchInjectedWallets(
  onChange: (wallets: InjectedWalletInfo[]) => void,
  options: {
    delaysMs?: number[]
    pollIntervalMs?: number
    emitInitial?: boolean
  } = {}
): () => void {
  const keyOf = (wallets: InjectedWalletInfo[]) =>
    wallets.map((w) => w.source).join("\0")
  let hasEmitted = false
  let lastKey =
    options.emitInitial === false ? keyOf(listInjectedWallets()) : ""
  const emit = () => {
    const wallets = listInjectedWallets()
    const key = keyOf(wallets)
    if ((hasEmitted || options.emitInitial === false) && key === lastKey) return
    hasEmitted = true
    lastKey = key
    onChange(wallets)
  }
  if (options.emitInitial !== false) emit()
  if (typeof window === "undefined") return () => {}

  const delays = options.delaysMs ?? DEFAULT_DETECTION_DELAYS_MS
  const pollMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  const timers = delays.map((delay) => setTimeout(emit, delay))
  const lateTimer = pollMs > 0 ? window.setInterval(emit, pollMs) : undefined
  window.addEventListener("load", emit, { once: true })
  return () => {
    for (const timer of timers) clearTimeout(timer)
    if (lateTimer !== undefined) window.clearInterval(lateTimer)
    window.removeEventListener("load", emit)
  }
}

/**
 * Extensions inject their entry when the page loads, a moment after our
 * script can run, so look for a short while before deciding there are none.
 */
export async function injectedWalletSources(waitMs = 1200): Promise<string[]> {
  const deadline = Date.now() + waitMs
  for (;;) {
    const sources = listInjectedWallets().map((wallet) => wallet.source)
    if (sources.length > 0 || Date.now() >= deadline) return sources
    await sleep(100)
  }
}

function cryptoTypeOf(account: InjectedAccount): WalletCryptoType | null {
  // Polkadot.js accounts from before key types were published are sr25519.
  if (!account.type || account.type === "sr25519") return "sr25519"
  if (account.type === "ed25519") return "ed25519"
  // ecdsa and ethereum accounts cannot be Bittensor coldkeys.
  return null
}

async function enable(source: string): Promise<Injected> {
  const known = enabled.get(source)
  if (known) return known
  const extension = injectedWeb3()[source]
  if (!extension?.enable) throw new WalletError("no_extension")
  const injected = await extension.enable(WALLET_APP_NAME)
  enabled.set(source, injected)
  return injected
}

async function accountsFromSource(source: string): Promise<WalletAccount[]> {
  const injected = await enable(source)
  const accounts = await injected.accounts.get()
  return accounts.flatMap((account): WalletAccount[] => {
    const cryptoType = cryptoTypeOf(account)
    if (!cryptoType || typeof account.address !== "string") return []
    return [
      {
        address: account.address,
        name: account.name?.trim() || shortAddress(account.address),
        source,
        cryptoType,
      },
    ]
  })
}

function isUserRejection(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : typeof error === "object" &&
            error !== null &&
            "message" in error &&
            typeof error.message === "string"
          ? error.message
          : ""
  if (/message port|port closed|receiving end does not exist/i.test(message)) {
    return false
  }
  return /reject|cancel|declin|denied|not allow|unauthoriz|(?:popup|window|dialog)\s+closed/i.test(
    message
  )
}

/**
 * Connects one specific wallet extension (e.g. "taostats") and returns its
 * sr25519/ed25519 accounts without prompting any other installed extension.
 */
export async function connectWalletSource(
  source: string
): Promise<WalletAccount[]> {
  if (typeof injectedWeb3()[source]?.enable !== "function") {
    throw new WalletError(
      listInjectedWallets().length > 0 ? "connect_failed" : "no_extension"
    )
  }
  let accounts: WalletAccount[]
  try {
    accounts = await accountsFromSource(source)
  } catch (caught) {
    if (caught instanceof WalletError) throw caught
    throw new WalletError(
      isUserRejection(caught) ? "rejected" : "connect_failed"
    )
  }
  if (accounts.length > 0) return dedupeAccounts(accounts)
  throw new WalletError("no_accounts")
}

/**
 * Asks installed wallets to connect and lists the accounts that can be
 * Bittensor coldkeys. Pass `sources` to connect only chosen wallets. A wallet
 * the person declines is skipped; only when all of them decline is that the
 * answer.
 */
export async function connectWallets(
  options: { waitMs?: number; sources?: string[] } = {}
): Promise<WalletAccount[]> {
  const requested = Boolean(options.sources && options.sources.length > 0)
  const sources = requested
    ? options.sources!.filter(
        (source) => typeof injectedWeb3()[source]?.enable === "function"
      )
    : await injectedWalletSources(options.waitMs)
  if (sources.length === 0) {
    throw new WalletError(
      requested && listInjectedWallets().length > 0
        ? "connect_failed"
        : "no_extension"
    )
  }
  const results = await Promise.allSettled(
    sources.map((source) => accountsFromSource(source))
  )
  const accounts = results.flatMap((r) =>
    r.status === "fulfilled" ? r.value : []
  )
  if (accounts.length > 0) return dedupeAccounts(accounts)
  if (
    results.some((r) => r.status === "rejected" && !isUserRejection(r.reason))
  ) {
    throw new WalletError("connect_failed")
  }
  if (results.every((r) => r.status === "rejected")) {
    throw new WalletError("rejected")
  }
  throw new WalletError("no_accounts")
}

/** Two extensions can hold the same key; offer it once. */
function dedupeAccounts(accounts: WalletAccount[]): WalletAccount[] {
  const seen = new Set<string>()
  return accounts.filter((account) => {
    const key = publicKeyHex(account.address) ?? account.address
    if (seen.has(`${key}:${account.cryptoType}`)) return false
    seen.add(`${key}:${account.cryptoType}`)
    return true
  })
}

/** Hex of the exact UTF-8 bytes of `text`, as signRaw expects `data`. */
export function utf8ToHex(text: string): string {
  return `0x${Array.from(new TextEncoder().encode(text), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("")}`
}

const SIGNATURE_HEX = /^0x[0-9a-f]{128}$/

/**
 * A 64-byte signature as 0x hex. Some signers prefix the MultiSignature type
 * byte (0x00 ed25519, 0x01 sr25519); the backend wants the bare 64 bytes.
 */
export function normalizeSignature(raw: string): string | null {
  const hex = raw.trim().toLowerCase()
  const prefixed = hex.startsWith("0x") ? hex : `0x${hex}`
  if (SIGNATURE_HEX.test(prefixed)) return prefixed
  if (/^0x0[01][0-9a-f]{128}$/.test(prefixed)) return `0x${prefixed.slice(4)}`
  return null
}

/**
 * Signs the challenge line with the chosen account. The wallet shows the
 * person this exact text before they approve it.
 */
export async function signWithWallet(
  account: WalletAccount,
  message: string
): Promise<string> {
  const injected = await enable(account.source)
  if (typeof injected.signer?.signRaw !== "function") {
    throw new WalletError("unsupported")
  }
  let result: { signature: string }
  try {
    result = await injected.signer.signRaw({
      address: account.address,
      data: utf8ToHex(message),
      type: "bytes",
    })
  } catch {
    // Extensions reject with their own text ("Cancelled", "Rejected by
    // user"); none of it is shown, and declining is the common case.
    throw new WalletError("rejected")
  }
  const signature =
    typeof result?.signature === "string"
      ? normalizeSignature(result.signature)
      : null
  if (!signature) throw new WalletError("bad_signature")
  return signature
}

let nextSignerRequest = 1

/**
 * A transaction signer for one wallet account, for `@polkadot/api`'s
 * `signAndSend(address, { signer })`. The wallet shows the person the call
 * and asks them to approve it. Refuses to sign for any other address, and
 * turns a decline into `WalletError("rejected")` like signRaw does.
 */
export async function walletTransactionSigner(
  account: WalletAccount
): Promise<WalletTransactionSigner> {
  const injected = await enable(account.source)
  const signPayload = injected.signer?.signPayload
  if (typeof signPayload !== "function") {
    throw new WalletError("unsupported")
  }
  return {
    async signPayload(payload) {
      if (!sameWalletKey(payload.address, account.address)) {
        throw new WalletError("unsupported")
      }
      let result: Awaited<ReturnType<typeof signPayload>>
      try {
        result = await signPayload.call(injected.signer, payload)
      } catch {
        throw new WalletError("rejected")
      }
      if (typeof result?.signature !== "string" || !result.signature) {
        throw new WalletError("bad_signature")
      }
      return {
        id: typeof result.id === "number" ? result.id : nextSignerRequest++,
        signature: result.signature,
        ...(result.signedTransaction
          ? { signedTransaction: result.signedTransaction }
          : {}),
      }
    },
  }
}

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

function base58Decode(text: string): Uint8Array | null {
  let value = 0n
  for (const char of text) {
    const digit = BASE58_ALPHABET.indexOf(char)
    if (digit < 0) return null
    value = value * 58n + BigInt(digit)
  }
  const bytes: number[] = []
  while (value > 0n) {
    bytes.unshift(Number(value & 0xffn))
    value >>= 8n
  }
  for (const char of text) {
    if (char !== "1") break
    bytes.unshift(0)
  }
  return Uint8Array.from(bytes)
}

/**
 * The 32-byte public key inside an SS58 address, as hex, or null when the
 * text is not shaped like one. Used only to match the same key written with
 * different network prefixes; the backend validates addresses itself.
 */
export function publicKeyHex(address: string): string | null {
  const bytes = base58Decode(address.trim())
  if (!bytes || bytes.length < 35) return null
  const prefixLength = bytes[0]! < 64 ? 1 : bytes[0]! < 128 ? 2 : 0
  if (prefixLength === 0 || bytes.length !== prefixLength + 32 + 2) return null
  return Array.from(bytes.slice(prefixLength, prefixLength + 32), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("")
}

/** Whether two addresses name the same key, whatever their SS58 prefix. */
export function sameWalletKey(a: string, b: string): boolean {
  if (a.trim() === b.trim()) return true
  const left = publicKeyHex(a)
  return left !== null && left === publicKeyHex(b)
}

/** "5GrwvaEF…oHGKutQY": enough to recognise, short enough to fit. */
export function shortAddress(address: string): string {
  const value = address.trim()
  return value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-8)}` : value
}

/** Forget enabled wallets (tests, and sign-out). */
export function resetWalletConnections(): void {
  enabled.clear()
}
