import { app, BrowserWindow, dialog, ipcMain, safeStorage } from "electron"
import type { IpcMainInvokeEvent } from "electron"
import { randomBytes, randomUUID } from "node:crypto"
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { join, sep } from "node:path"
import {
  type BtauthScheme,
  type BtauthSigner,
  btauthHeaders,
  isSs58Address,
  ss58Decode,
} from "./btauth"
import {
  BITTENSOR_SS58_PREFIX,
  canSealSecrets,
  ed25519PublicKey,
  ed25519Sign,
  LOCAL_WALLET_DIR,
  type SecretCipher,
  ss58Encode,
} from "./localWallet"

/**
 * Ditto Desktop's no-sign-in gamma path (Gamma Integration Standard V1.3
 * §4a, DITTO-2803): a payment hotkey on this computer that has spent gamma
 * at Ditto's SN118 service calls Ditto Router with btauth/1 signatures and
 * nothing else. No Ditto account, sign-in, API key or linking is involved;
 * the server creates the hotkey's account on its first credited spend.
 *
 * The payment hotkey is deliberately NOT the instant-start key in
 * localWallet.ts. That key signs Ditto sign-in challenges and may already be
 * registered as a Sign in with Bittensor identity, and the server refuses to
 * credit gamma to a key registered for sign-in. So this is a separate role
 * with a separate file: either a dedicated ed25519 key created here, or a
 * copy of a btcli hotkey the person chose, both sealed with safeStorage.
 *
 * The renderer can read the address, the public balance and the discovered
 * service, import a btcli hotkey through a native file chooser it cannot
 * steer, and ask for one btauth/1 request to an allowlisted Ditto Router
 * route. It never sees a secret and cannot sign anything else.
 */

export const GAMMA_WALLET_CHANNEL = "desktop:gamma-wallet"
export const GAMMA_WALLET_FILE = "gamma-payment-hotkey.json"
export const SN118_NETUID = 118
export const SERVICES_DOCUMENT_PATH = "/api/v5/chain-gamma/public/services.json"

/** The paid routes btauth may be used on, relative to the OpenAPI server. */
export const GAMMA_ROUTES: ReadonlyArray<{ method: string; path: string }> = [
  { method: "POST", path: "/v1/chat/completions" },
  { method: "POST", path: "/v1/messages" },
  { method: "GET", path: "/v1/models" },
]

const MAX_REQUEST_BYTES = 1_000_000
const MAX_RESPONSE_CHARS = 1_000_000
const MAX_KEYFILE_BYTES = 64 * 1024
const SERVICES_TTL_MS = 5 * 60_000
const FETCH_TIMEOUT_MS = 15_000

export type GammaWalletErrorCode =
  /** This computer cannot seal a key. */
  | "unavailable"
  /** No payment hotkey exists yet. */
  | "missing"
  /** The request is not an allowlisted Ditto Router route. */
  | "refused"
  /** The chosen key file is encrypted or not a hotkey this app can use. */
  | "unsupported"
  /** The person cancelled the chooser or the confirmation. */
  | "cancelled"
  /** Ditto's services document could not be read or is not valid. */
  | "offline"
  /** The pricing document gave no valid default model to send. */
  | "unpriced"
  | "failed"

export class GammaWalletError extends Error {
  constructor(readonly code: GammaWalletErrorCode) {
    super(`gamma wallet: ${code}`)
    this.name = "GammaWalletError"
  }
}

// --- trusted URLs ----------------------------------------------------------

/**
 * Ditto's own HTTPS hosts (heyditto.ai and subdomains, default port, no
 * credentials). Loopback HTTP only for the disposable smoke profile.
 */
export function isTrustedDittoUrl(
  raw: unknown,
  allowLoopback = false
): boolean {
  if (typeof raw !== "string" || !raw) return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.username || url.password) return false
  if (url.protocol === "https:")
    return (
      (url.hostname === "heyditto.ai" ||
        url.hostname.endsWith(".heyditto.ai")) &&
      (url.port === "" || url.port === "443")
    )
  return (
    allowLoopback &&
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost")
  )
}

// --- services discovery ------------------------------------------------------

export interface GammaServices {
  netuid: number
  /** The receiver every request is bound to: the first SN118 publisher. */
  publisher: string
  publishers: string[]
  /** The OpenAPI `servers[0].url` the paid routes live under. */
  inferenceBase: string
  balanceUrl: string
  openapiUrl: string
  pricingUrl: string | null
  defaultModel: string | null
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

/**
 * Validates the V1.3 services document and the OpenAPI spec it links, and
 * returns only what the client may use. Anything off-host or malformed is
 * refused rather than guessed at.
 */
export function parseGammaServices(
  servicesDoc: unknown,
  openapiDoc: unknown,
  pricingDoc: unknown,
  options: { allowLoopback?: boolean; openapiUrl?: string } = {}
): GammaServices {
  const loop = options.allowLoopback === true
  const doc = record(servicesDoc)
  if (!doc) throw new GammaWalletError("offline")
  const publishers = (Array.isArray(doc.publishers) ? doc.publishers : [])
    .map(record)
    .filter(
      (p): p is Record<string, unknown> =>
        p !== null && p.netuid === SN118_NETUID && isSs58Address(p.hotkey)
    )
    .map((p) => p.hotkey as string)
  const payment = (Array.isArray(doc.payments) ? doc.payments : [])
    .map(record)
    .find(
      (p) =>
        p !== null &&
        p.type === "gamma" &&
        p.signature === "btauth/1" &&
        isTrustedDittoUrl(p.balance, loop)
    )
  const openapiEntry = (Array.isArray(doc.services) ? doc.services : [])
    .map(record)
    .find(
      (s) =>
        s !== null &&
        s.type === "openapi" &&
        isTrustedDittoUrl(s.endpoint, loop)
    )
  if (!publishers.length || !payment || !openapiEntry)
    throw new GammaWalletError("offline")
  const openapiUrl = String(openapiEntry.endpoint)
  if (options.openapiUrl && options.openapiUrl !== openapiUrl)
    throw new GammaWalletError("offline")

  const spec = record(openapiDoc)
  const server = record(Array.isArray(spec?.servers) ? spec.servers[0] : null)
  const inferenceBase =
    typeof server?.url === "string" ? server.url.replace(/\/+$/, "") : ""
  const paths = record(spec?.paths)
  if (
    !isTrustedDittoUrl(inferenceBase, loop) ||
    new URL(inferenceBase).search ||
    !paths ||
    !record(paths["/v1/chat/completions"])
  )
    throw new GammaWalletError("offline")

  const pricing = record(pricingDoc)
  const defaultModel =
    typeof pricing?.default_model === "string" &&
    /^[A-Za-z0-9._:/@-]{1,128}$/.test(pricing.default_model)
      ? pricing.default_model
      : null
  return {
    netuid: SN118_NETUID,
    publisher: publishers[0],
    publishers,
    inferenceBase,
    balanceUrl: String(payment.balance),
    openapiUrl,
    pricingUrl: isTrustedDittoUrl(doc.pricing, loop)
      ? String(doc.pricing)
      : null,
    defaultModel,
  }
}

/**
 * Whether method+url is one of the paid routes under the discovered
 * inference base. The renderer's only way to get a btauth signature.
 */
export function isAllowedGammaRequest(
  services: Pick<GammaServices, "inferenceBase">,
  method: unknown,
  url: unknown
): boolean {
  if (typeof method !== "string" || typeof url !== "string") return false
  let target: URL
  let base: URL
  try {
    target = new URL(url)
    base = new URL(services.inferenceBase)
  } catch {
    return false
  }
  if (
    target.origin !== base.origin ||
    target.username ||
    target.password ||
    target.search ||
    target.hash
  )
    return false
  const prefix = base.pathname.replace(/\/+$/, "")
  if (!target.pathname.startsWith(`${prefix}/`)) return false
  const route = target.pathname.slice(prefix.length)
  return GAMMA_ROUTES.some(
    (r) => r.method === method.toUpperCase() && r.path === route
  )
}

// --- the payment hotkey ------------------------------------------------------

type StoredPaymentKey = {
  v: 1
  role: "gamma-payment"
  cryptoType: BtauthScheme
  ss58Prefix: number
  address: string
  publicKey: string
  source: "desktop" | "btcli"
  /** btcli wallet and hotkey names, for showing the person their commands. */
  btcli: { wallet: string; hotkey: string } | null
  createdAt: string
  /**
   * base64 of safeStorage.encryptString(hex secret): the 32-byte ed25519
   * seed, or the 64-byte sr25519 secret key.
   */
  sealed: string
}

const NAME = /^[A-Za-z0-9._-]{1,64}$/

function isStoredPaymentKey(value: unknown): value is StoredPaymentKey {
  const r = record(value)
  if (!r) return false
  const btcli = r.btcli === null ? null : record(r.btcli)
  return (
    r.v === 1 &&
    r.role === "gamma-payment" &&
    (r.cryptoType === "ed25519" || r.cryptoType === "sr25519") &&
    r.ss58Prefix === BITTENSOR_SS58_PREFIX &&
    typeof r.address === "string" &&
    typeof r.publicKey === "string" &&
    /^[0-9a-f]{64}$/.test(r.publicKey) &&
    (r.source === "desktop" || r.source === "btcli") &&
    (r.btcli === null ||
      (btcli !== null &&
        typeof btcli.wallet === "string" &&
        NAME.test(btcli.wallet) &&
        typeof btcli.hotkey === "string" &&
        NAME.test(btcli.hotkey))) &&
    typeof r.createdAt === "string" &&
    typeof r.sealed === "string" &&
    r.sealed.length > 0
  )
}

type Sr25519 = {
  sign(
    message: Uint8Array,
    publicKey: Uint8Array,
    secretKey: Uint8Array
  ): Uint8Array
  verify(
    message: Uint8Array,
    signature: Uint8Array,
    publicKey: Uint8Array
  ): boolean
  pairFromSeed(seed: Uint8Array): {
    publicKey: Uint8Array
    secretKey: Uint8Array
  }
}

/**
 * sr25519 comes from @polkadot/util-crypto (schnorrkel in WASM, substrate
 * signing context), loaded only when an sr25519 btcli hotkey is used. The
 * Desktop's own payment key is ed25519 and needs only node:crypto.
 */
let sr25519Loader: Promise<Sr25519> | undefined
/** Tests: forget the cached loader so a load can be observed again. */
export function resetSr25519Loader(): void {
  sr25519Loader = undefined
}

export function loadSr25519(
  importCrypto: () => Promise<typeof import("@polkadot/util-crypto")> = () =>
    import("@polkadot/util-crypto")
): Promise<Sr25519> {
  sr25519Loader ??= importCrypto()
    .then(async (crypto): Promise<Sr25519> => {
      await crypto.cryptoWaitReady()
      return {
        sign: (message, publicKey, secretKey) =>
          crypto.sr25519Sign(message, { publicKey, secretKey }),
        verify: (message, signature, publicKey) =>
          crypto.sr25519Verify(message, signature, publicKey),
        pairFromSeed: (seed) => crypto.sr25519PairFromSeed(seed),
      }
    })
    .catch((error: unknown): never => {
      // A failed load is not remembered, so a later attempt can retry.
      sr25519Loader = undefined
      throw error
    })
  return sr25519Loader
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")
const sigHex = (bytes: Uint8Array) => `0x${hex(bytes)}`

function fromHex(value: unknown, length: number): Uint8Array | null {
  if (typeof value !== "string") return null
  const text = value.startsWith("0x") ? value.slice(2) : value
  if (text.length !== length * 2 || !/^[0-9a-fA-F]+$/.test(text)) return null
  return new Uint8Array(Buffer.from(text, "hex"))
}

const equalBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i])

export interface ParsedHotkey {
  cryptoType: BtauthScheme
  publicKey: Uint8Array
  /** ed25519: 32-byte seed. sr25519: 64-byte secret key. */
  secret: Uint8Array
  address: string
}

/**
 * Reads a btcli (bittensor-wallet) hotkey keyfile: plaintext JSON with
 * `publicKey`, `secretSeed` and/or `privateKey`, and `ss58Address`.
 * Encrypted keyfiles are refused (Desktop never asks for a wallet password).
 * The scheme is never trusted from the file: the public key is re-derived
 * under ed25519 and sr25519, and an sr25519 secret key must produce a
 * signature that verifies, before anything is accepted.
 */
export async function parseBtcliHotkey(
  text: string,
  sr25519: () => Promise<Sr25519> = loadSr25519
): Promise<ParsedHotkey> {
  let json: Record<string, unknown> | null
  try {
    json = record(JSON.parse(text))
  } catch {
    json = null
  }
  if (!json) throw new GammaWalletError("unsupported")
  const publicKey = fromHex(json.publicKey, 32)
  if (!publicKey) throw new GammaWalletError("unsupported")
  const address = ss58Encode(publicKey, BITTENSOR_SS58_PREFIX)
  const declared = json.ss58Address
  if (typeof declared === "string" && declared) {
    const declaredKey = ss58Decode(declared)
    if (!declaredKey || !equalBytes(declaredKey, publicKey))
      throw new GammaWalletError("unsupported")
  }
  const seed = fromHex(json.secretSeed, 32)
  const privateKey = fromHex(json.privateKey, 64)
  try {
    if (seed && equalBytes(ed25519PublicKey(seed), publicKey))
      return {
        cryptoType: "ed25519",
        publicKey,
        secret: new Uint8Array(seed),
        address,
      }
    if (privateKey) {
      const edSeed = privateKey.subarray(0, 32)
      if (equalBytes(ed25519PublicKey(edSeed), publicKey))
        return {
          cryptoType: "ed25519",
          publicKey,
          secret: new Uint8Array(edSeed),
          address,
        }
    }
    const sr = await sr25519()
    let secretKey: Uint8Array | null = null
    if (seed) {
      const pair = sr.pairFromSeed(seed)
      if (equalBytes(pair.publicKey, publicKey)) secretKey = pair.secretKey
    }
    if (!secretKey && privateKey) secretKey = privateKey
    if (secretKey) {
      const probe = randomBytes(32)
      if (sr.verify(probe, sr.sign(probe, publicKey, secretKey), publicKey))
        return {
          cryptoType: "sr25519",
          publicKey,
          secret: new Uint8Array(secretKey),
          address,
        }
    }
  } catch (error) {
    if (error instanceof GammaWalletError) throw error
  } finally {
    seed?.fill(0)
    privateKey?.fill(0)
  }
  throw new GammaWalletError("unsupported")
}

/** `<wallets>/<wallet>/hotkeys/<hotkey>` names, when the path has that shape. */
export function btcliNames(
  file: string
): { wallet: string; hotkey: string } | null {
  const parts = file.split(sep)
  const hotkey = parts.at(-1) ?? ""
  if (parts.at(-2) !== "hotkeys") return null
  const wallet = parts.at(-3) ?? ""
  return NAME.test(wallet) && NAME.test(hotkey) ? { wallet, hotkey } : null
}

export interface PaymentKeyStatus {
  available: boolean
  hasKey: boolean
  address: string | null
  cryptoType: BtauthScheme | null
  source: "desktop" | "btcli" | null
  btcli: { wallet: string; hotkey: string } | null
}

export class GammaPaymentKey {
  readonly file: string

  constructor(
    readonly dir: string,
    private readonly cipher: SecretCipher,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly sr25519: () => Promise<Sr25519> = loadSr25519
  ) {
    this.file = join(dir, GAMMA_WALLET_FILE)
  }

  available(): boolean {
    return canSealSecrets(this.cipher, this.platform)
  }

  status(): PaymentKeyStatus {
    const stored = this.read()
    return {
      available: this.available(),
      hasKey: stored !== null,
      address: stored?.address ?? null,
      cryptoType: stored?.cryptoType ?? null,
      source: stored?.source ?? null,
      btcli: stored?.btcli ?? null,
    }
  }

  /** The payment hotkey's address, creating a dedicated ed25519 key once. */
  address(): string {
    const stored = this.read()
    if (stored) return this.checked(stored).address
    if (!this.available()) throw new GammaWalletError("unavailable")
    const seed = new Uint8Array(randomBytes(32))
    try {
      return this.store(
        {
          cryptoType: "ed25519",
          publicKey: ed25519PublicKey(seed),
          secret: seed,
          address: "",
        },
        "desktop",
        null
      ).address
    } finally {
      seed.fill(0)
    }
  }

  /**
   * Makes `parsed` the payment hotkey. A key that was here before is kept,
   * renamed beside it, never deleted: it may hold credited gamma.
   */
  adopt(
    parsed: ParsedHotkey,
    names: { wallet: string; hotkey: string } | null
  ): StoredPaymentKey {
    if (!this.available()) throw new GammaWalletError("unavailable")
    const previous = this.read()
    if (previous && previous.publicKey === hex(parsed.publicKey))
      return previous
    if (previous) {
      const archive = join(
        this.dir,
        `gamma-payment-hotkey.${Date.now()}.${randomUUID().slice(0, 8)}.json`
      )
      renameSync(this.file, archive)
      chmodSync(archive, 0o600)
    }
    return this.store(parsed, "btcli", names)
  }

  /** The signer for the stored key. The secret is unsealed per signature. */
  signer(): BtauthSigner {
    const stored = this.read()
    if (!stored) throw new GammaWalletError("missing")
    const checked = this.checked(stored)
    const publicKey = new Uint8Array(Buffer.from(checked.publicKey, "hex"))
    return {
      scheme: checked.cryptoType,
      address: checked.address,
      sign: async (message) => {
        const secret = this.unseal(checked)
        try {
          if (checked.cryptoType === "ed25519")
            return sigHex(ed25519Sign(secret, message))
          const sr = await this.sr25519()
          return sigHex(sr.sign(message, publicKey, secret))
        } finally {
          secret.fill(0)
        }
      },
    }
  }

  private checked(stored: StoredPaymentKey): StoredPaymentKey {
    if (ss58Encode(Buffer.from(stored.publicKey, "hex")) !== stored.address)
      throw new GammaWalletError("failed")
    return stored
  }

  private read(): StoredPaymentKey | null {
    let raw: string
    try {
      if (lstatSync(this.file).isSymbolicLink())
        throw new GammaWalletError("failed")
      raw = readFileSync(this.file, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null
      if (error instanceof GammaWalletError) throw error
      throw new GammaWalletError("failed")
    }
    // A key that exists but cannot be read is never replaced: it may hold
    // someone's credited balance.
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new GammaWalletError("failed")
    }
    if (!isStoredPaymentKey(parsed)) throw new GammaWalletError("failed")
    return parsed
  }

  private unseal(stored: StoredPaymentKey): Uint8Array {
    if (!this.available()) throw new GammaWalletError("unavailable")
    let text: string
    try {
      text = this.cipher.decryptString(Buffer.from(stored.sealed, "base64"))
    } catch {
      throw new GammaWalletError("failed")
    }
    const length = stored.cryptoType === "ed25519" ? 32 : 64
    const secret = fromHex(text, length)
    if (!secret) throw new GammaWalletError("failed")
    if (
      stored.cryptoType === "ed25519" &&
      hex(ed25519PublicKey(secret)) !== stored.publicKey
    ) {
      secret.fill(0)
      throw new GammaWalletError("failed")
    }
    return secret
  }

  private store(
    key: ParsedHotkey,
    source: StoredPaymentKey["source"],
    names: StoredPaymentKey["btcli"]
  ): StoredPaymentKey {
    const stored: StoredPaymentKey = {
      v: 1,
      role: "gamma-payment",
      cryptoType: key.cryptoType,
      ss58Prefix: BITTENSOR_SS58_PREFIX,
      address: ss58Encode(key.publicKey),
      publicKey: hex(key.publicKey),
      source,
      btcli: names,
      createdAt: new Date().toISOString(),
      sealed: this.cipher.encryptString(hex(key.secret)).toString("base64"),
    }
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    if (lstatSync(this.dir).isSymbolicLink())
      throw new GammaWalletError("failed")
    chmodSync(this.dir, 0o700)
    const temporary = `${this.file}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify(stored), {
        mode: 0o600,
        flag: "wx",
      })
      renameSync(temporary, this.file)
      chmodSync(this.file, 0o600)
    } finally {
      rmSync(temporary, { force: true })
    }
    return stored
  }
}

// --- the gamma client ------------------------------------------------------

export interface GammaBalance {
  hotkey: string
  credited_usd: string
  used_usd: string
  remaining_usd: string
}

const DECIMAL = /^-?\d{1,15}(\.\d{1,18})?$/

export function parseGammaBalance(
  value: unknown,
  hotkey: string
): GammaBalance {
  const r = record(value)
  if (
    !r ||
    r.hotkey !== hotkey ||
    ![r.credited_usd, r.used_usd, r.remaining_usd].every(
      (v) => typeof v === "string" && DECIMAL.test(v)
    )
  )
    throw new GammaWalletError("offline")
  return {
    hotkey,
    credited_usd: r.credited_usd as string,
    used_usd: r.used_usd as string,
    remaining_usd: r.remaining_usd as string,
  }
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface GammaClientOptions {
  key: GammaPaymentKey
  apiBase: string
  allowLoopback?: boolean
  fetchImpl?: FetchLike
  now?: () => number
}

/**
 * Discovers the service from Ditto's services document (cached five
 * minutes), reads the public balance, and sends btauth/1-signed requests to
 * the paid routes only.
 */
export class GammaClient {
  private services: { value: GammaServices; at: number } | null = null
  private readonly fetchImpl: FetchLike
  private readonly now: () => number

  constructor(private readonly options: GammaClientOptions) {
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init))
    this.now = options.now ?? Date.now
  }

  get key(): GammaPaymentKey {
    return this.options.key
  }

  private async getJson(url: string): Promise<unknown> {
    if (!isTrustedDittoUrl(url, this.options.allowLoopback))
      throw new GammaWalletError("offline")
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
    } catch {
      throw new GammaWalletError("offline")
    }
    if (!response.ok) throw new GammaWalletError("offline")
    try {
      return await response.json()
    } catch {
      throw new GammaWalletError("offline")
    }
  }

  async discover(): Promise<GammaServices> {
    if (this.services && this.now() - this.services.at < SERVICES_TTL_MS)
      return this.services.value
    const base = this.options.apiBase.replace(/\/+$/, "")
    const servicesDoc = await this.getJson(`${base}${SERVICES_DOCUMENT_PATH}`)
    const doc = record(servicesDoc)
    const openapi = (Array.isArray(doc?.services) ? doc.services : [])
      .map(record)
      .find((s) => s?.type === "openapi")
    const openapiUrl =
      typeof openapi?.endpoint === "string" ? openapi.endpoint : ""
    const openapiDoc = await this.getJson(openapiUrl)
    const pricingDoc =
      typeof doc?.pricing === "string"
        ? await this.getJson(doc.pricing).catch(() => null)
        : null
    const value = parseGammaServices(servicesDoc, openapiDoc, pricingDoc, {
      allowLoopback: this.options.allowLoopback,
      openapiUrl,
    })
    // Cache only a complete discovery. Without a priced default model the
    // next call fetches again, so a transient pricing failure recovers.
    this.services = value.defaultModel ? { value, at: this.now() } : null
    return value
  }

  /** The public balance of the payment hotkey (no signature needed). */
  async balance(): Promise<GammaBalance> {
    const status = this.key.status()
    if (!status.address) throw new GammaWalletError("missing")
    const services = await this.discover()
    const url = new URL(services.balanceUrl)
    url.searchParams.set("hotkey", status.address)
    return parseGammaBalance(await this.getJson(url.toString()), status.address)
  }

  /**
   * One btauth/1-signed request to a paid route. A fresh nonce is signed on
   * every call, so a retry is a new call, never a resend.
   */
  async signedFetch(
    url: string,
    init: {
      method?: string
      body?: string | Uint8Array | null
      headers?: Record<string, string>
      signal?: AbortSignal
    } = {}
  ): Promise<Response> {
    const method = (init.method ?? "GET").toUpperCase()
    const services = await this.discover()
    if (!isAllowedGammaRequest(services, method, url))
      throw new GammaWalletError("refused")
    const body =
      typeof init.body === "string"
        ? new TextEncoder().encode(init.body)
        : (init.body ?? new Uint8Array())
    if (body.length > MAX_REQUEST_BYTES) throw new GammaWalletError("refused")
    if (method === "GET" && body.length) throw new GammaWalletError("refused")
    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(init.headers ?? {})) {
      const lower = name.toLowerCase()
      // Only btauth authenticates this path; no key or forged btauth header
      // from the caller is passed along.
      if (
        lower === "authorization" ||
        lower === "x-api-key" ||
        lower === "cookie" ||
        lower.startsWith("x-bittensor-")
      )
        continue
      if (typeof value === "string") headers[name] = value
    }
    const signer = this.key.signer()
    Object.assign(
      headers,
      await btauthHeaders(signer, {
        method,
        url,
        body,
        receiver: services.publisher,
      })
    )
    return this.fetchImpl(url, {
      method,
      headers,
      body: method === "GET" ? undefined : Buffer.from(body),
      redirect: "error",
      signal: init.signal,
    })
  }

  /** The OpenAI-compatible base (`…/v1`) and default model, for local chat. */
  async chatTarget(): Promise<{ baseUrl: string; model: string }> {
    const services = await this.discover()
    // No priced default model means discovery is incomplete: refuse here
    // rather than send a request with no model.
    if (!services.defaultModel) throw new GammaWalletError("unpriced")
    return {
      baseUrl: `${services.inferenceBase}/v1`,
      model: services.defaultModel,
    }
  }
}

// --- IPC ------------------------------------------------------------------

type GammaWalletResult =
  | { ok: true; value: unknown }
  | { ok: false; code: GammaWalletErrorCode | "unauthorized" }

interface GammaWalletOptions {
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isQuitting: () => boolean
  logError: (message: string, error?: unknown) => void
  apiBase: string
  allowLoopback?: boolean
  /** Tests: the secret store, fetch and the native chooser/confirmation. */
  cipher?: SecretCipher
  fetchImpl?: FetchLike
  chooseHotkeyFile?: () => Promise<string | null>
  confirmHotkey?: (details: {
    address: string
    cryptoType: BtauthScheme
    names: { wallet: string; hotkey: string } | null
    replacing: string | null
  }) => Promise<boolean>
}

function appWindow(): BrowserWindow | undefined {
  return (
    BrowserWindow.getFocusedWindow() ??
    BrowserWindow.getAllWindows().find((window) => !window.isDestroyed())
  )
}

async function chooseHotkeyFileNatively(): Promise<string | null> {
  const wallets = join(homedir(), ".bittensor", "wallets")
  const window = appWindow()
  const options = {
    title: "Choose a btcli hotkey file",
    buttonLabel: "Use hotkey",
    defaultPath: existsSync(wallets) ? wallets : homedir(),
    properties: ["openFile" as const, "showHiddenFiles" as const],
  }
  const selection = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  return selection.canceled ? null : (selection.filePaths[0] ?? null)
}

async function confirmHotkeyNatively(details: {
  address: string
  cryptoType: BtauthScheme
  names: { wallet: string; hotkey: string } | null
  replacing: string | null
}): Promise<boolean> {
  const window = appWindow()
  const label = details.names
    ? `${details.names.wallet}/${details.names.hotkey}`
    : "the chosen file"
  const lines = [
    `Hotkey: ${details.address} (${details.cryptoType}, ${label})`,
    "",
    "Ditto Desktop keeps a copy of this hotkey sealed in your system keychain and uses it only to sign Ditto Router requests. It never signs chain transactions and never sends the key anywhere.",
  ]
  if (details.replacing)
    lines.push(
      "",
      `The current payment hotkey ${details.replacing} is kept on this computer, not deleted.`
    )
  const options = {
    type: "question" as const,
    title: "Use a btcli hotkey",
    message: "Use this btcli hotkey for Ditto Router payments?",
    detail: lines.join("\n"),
    buttons: ["Cancel", "Use this hotkey"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }
  const result = window
    ? await dialog.showMessageBox(window, options)
    : await dialog.showMessageBox(options)
  return result.response === 1
}

function readKeyFile(file: string): string {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > MAX_KEYFILE_BYTES)
    throw new GammaWalletError("unsupported")
  return readFileSync(file, "utf8")
}

const METHODS = new Set([
  "status",
  "address",
  "services",
  "balance",
  "request",
  "import-btcli",
])

/** What the local chat engine needs: where to send and how to sign. */
export interface GammaTransport {
  chatTarget(): Promise<{ baseUrl: string; model: string }>
  signedFetch: GammaClient["signedFetch"]
}

export function registerGammaWallet(
  options: GammaWalletOptions
): GammaTransport {
  let client: GammaClient | undefined
  const getClient = () =>
    (client ??= new GammaClient({
      key: new GammaPaymentKey(
        join(app.getPath("userData"), LOCAL_WALLET_DIR),
        options.cipher ?? safeStorage
      ),
      apiBase: options.apiBase,
      allowLoopback: options.allowLoopback,
      fetchImpl: options.fetchImpl,
    }))
  const choose = options.chooseHotkeyFile ?? chooseHotkeyFileNatively
  const confirm = options.confirmHotkey ?? confirmHotkeyNatively

  ipcMain.handle(
    GAMMA_WALLET_CHANNEL,
    async (
      event,
      method: unknown,
      ...args: unknown[]
    ): Promise<GammaWalletResult> => {
      if (
        options.isQuitting() ||
        !options.trustedSender(event) ||
        typeof method !== "string" ||
        !METHODS.has(method)
      )
        return { ok: false, code: "unauthorized" }
      try {
        const gamma = getClient()
        switch (method) {
          case "status":
            return { ok: true, value: gamma.key.status() }
          case "address":
            return { ok: true, value: gamma.key.address() }
          case "services": {
            const s = await gamma.discover()
            return {
              ok: true,
              value: {
                netuid: s.netuid,
                publisher: s.publisher,
                inferenceBase: s.inferenceBase,
                balanceUrl: s.balanceUrl,
                defaultModel: s.defaultModel,
              },
            }
          }
          case "balance":
            return { ok: true, value: await gamma.balance() }
          case "request": {
            const req = record(args[0])
            if (
              !req ||
              typeof req.method !== "string" ||
              typeof req.url !== "string" ||
              (req.body !== undefined && typeof req.body !== "string")
            )
              return { ok: false, code: "refused" }
            const sessionId =
              typeof req.sessionId === "string" &&
              /^[A-Za-z0-9._:@-]{1,128}$/.test(req.sessionId)
                ? req.sessionId
                : null
            const response = await gamma.signedFetch(req.url, {
              method: req.method,
              body: req.body as string | undefined,
              headers: {
                Accept: "application/json",
                ...(req.body ? { "Content-Type": "application/json" } : {}),
                ...(sessionId ? { "X-Ditto-Session-Id": sessionId } : {}),
              },
              signal: AbortSignal.timeout(120_000),
            })
            const text = (await response.text()).slice(0, MAX_RESPONSE_CHARS)
            return {
              ok: true,
              value: {
                status: response.status,
                contentType: response.headers.get("content-type") ?? "",
                body: text,
              },
            }
          }
          case "import-btcli": {
            const file = await choose()
            if (!file) return { ok: false, code: "cancelled" }
            const parsed = await parseBtcliHotkey(readKeyFile(file))
            try {
              const names = btcliNames(file)
              const before = gamma.key.status()
              const replacing =
                before.address && before.address !== parsed.address
                  ? before.address
                  : null
              const accepted = await confirm({
                address: parsed.address,
                cryptoType: parsed.cryptoType,
                names,
                replacing,
              })
              if (!accepted) return { ok: false, code: "cancelled" }
              gamma.key.adopt(parsed, names)
              return { ok: true, value: gamma.key.status() }
            } finally {
              parsed.secret.fill(0)
            }
          }
        }
        return { ok: false, code: "unauthorized" }
      } catch (error) {
        if (error instanceof GammaWalletError) {
          if (
            !["refused", "cancelled", "missing", "unsupported"].includes(
              error.code
            )
          )
            options.logError(`Gamma payment hotkey: ${error.code}`)
          return { ok: false, code: error.code }
        }
        options.logError("Gamma payment hotkey failed", error)
        return { ok: false, code: "failed" }
      }
    }
  )
  // The local chat engine shares the same key and discovery, created lazily.
  return {
    chatTarget: () => getClient().chatTarget(),
    signedFetch: (url, init) => getClient().signedFetch(url, init),
  }
}
