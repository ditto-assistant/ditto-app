import { app, ipcMain, safeStorage } from "electron"
import type { IpcMainInvokeEvent } from "electron"
import {
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  randomBytes,
  randomUUID,
  sign as signWithKey,
} from "node:crypto"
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
import { join } from "node:path"

/**
 * Desktop instant start (DITTO-3077): a Bittensor key that lives on this
 * computer, so a new person can start chatting without signing up. The first
 * use creates an ed25519 key with Node's crypto; its 32-byte seed is sealed
 * with Electron safeStorage (the OS keychain) under
 * `userData/bittensor/`. The renderer can ask for the key's SS58 address and
 * ask it to sign a Ditto sign-in challenge. Nothing else: the seed never
 * leaves this process, and a message that is not a Ditto sign-in challenge
 * for this key is refused.
 */

export const LOCAL_WALLET_CHANNEL = "desktop:local-wallet"
export const LOCAL_WALLET_DIR = "bittensor"
export const LOCAL_WALLET_FILE = "local-wallet.json"
/** The SS58 address format Bittensor uses (backend walletsig). */
export const BITTENSOR_SS58_PREFIX = 42

/** The subset of Electron's safeStorage the wallet needs; tests pass a fake. */
export interface SecretCipher {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
  /** Linux only: "basic_text" means no keyring, so no real encryption. */
  getSelectedStorageBackend?(): string
}

export type LocalWalletErrorCode =
  /** This computer cannot seal a key, so none is created. */
  | "unavailable"
  /** The message is not a Ditto sign-in challenge for this key. */
  | "refused"
  /** Signing was asked for before the key existed. */
  | "missing"
  /** The stored key could not be read or does not match itself. */
  | "failed"

export class LocalWalletError extends Error {
  constructor(readonly code: LocalWalletErrorCode) {
    super(`local wallet: ${code}`)
    this.name = "LocalWalletError"
  }
}

// --- BLAKE2b-512 (RFC 7693) ---------------------------------------------
// SS58 checksums need BLAKE2b-512. Electron's BoringSSL build of Node does not
// promise createHash("blake2b512"), so this is a small pure implementation;
// it hashes about 40 bytes once per address.

const MASK_64 = (1n << 64n) - 1n
const BLAKE2B_IV = [
  0x6a09e667f3bcc908n,
  0xbb67ae8584caa73bn,
  0x3c6ef372fe94f82bn,
  0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n,
  0x9b05688c2b3e6c1fn,
  0x1f83d9abfb41bd6bn,
  0x5be0cd19137e2179n,
]
const BLAKE2B_SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
]

const rotr64 = (x: bigint, n: bigint) => ((x >> n) | (x << (64n - n))) & MASK_64

function mix(
  v: bigint[],
  a: number,
  b: number,
  c: number,
  d: number,
  x: bigint,
  y: bigint
): void {
  v[a] = (v[a] + v[b] + x) & MASK_64
  v[d] = rotr64(v[d] ^ v[a], 32n)
  v[c] = (v[c] + v[d]) & MASK_64
  v[b] = rotr64(v[b] ^ v[c], 24n)
  v[a] = (v[a] + v[b] + y) & MASK_64
  v[d] = rotr64(v[d] ^ v[a], 16n)
  v[c] = (v[c] + v[d]) & MASK_64
  v[b] = rotr64(v[b] ^ v[c], 63n)
}

export function blake2b512(input: Uint8Array): Uint8Array {
  const h = BLAKE2B_IV.slice()
  // Parameter block: digest length 64, no key, fanout 1, depth 1.
  h[0] ^= 0x01010000n ^ 64n
  const blocks = Math.max(1, Math.ceil(input.length / 128))
  let counter = 0n
  for (let index = 0; index < blocks; index += 1) {
    const chunk = input.subarray(index * 128, index * 128 + 128)
    const block = new Uint8Array(128)
    block.set(chunk)
    counter += BigInt(chunk.length)
    const m: bigint[] = []
    for (let word = 0; word < 16; word += 1) {
      let value = 0n
      for (let byte = 7; byte >= 0; byte -= 1)
        value = (value << 8n) | BigInt(block[word * 8 + byte])
      m.push(value)
    }
    const v = [...h, ...BLAKE2B_IV]
    v[12] ^= counter & MASK_64
    v[13] ^= counter >> 64n
    if (index === blocks - 1) v[14] ^= MASK_64
    for (let round = 0; round < 12; round += 1) {
      const s = BLAKE2B_SIGMA[round % 10]
      mix(v, 0, 4, 8, 12, m[s[0]], m[s[1]])
      mix(v, 1, 5, 9, 13, m[s[2]], m[s[3]])
      mix(v, 2, 6, 10, 14, m[s[4]], m[s[5]])
      mix(v, 3, 7, 11, 15, m[s[6]], m[s[7]])
      mix(v, 0, 5, 10, 15, m[s[8]], m[s[9]])
      mix(v, 1, 6, 11, 12, m[s[10]], m[s[11]])
      mix(v, 2, 7, 8, 13, m[s[12]], m[s[13]])
      mix(v, 3, 4, 9, 14, m[s[14]], m[s[15]])
    }
    for (let i = 0; i < 8; i += 1) h[i] ^= v[i] ^ v[i + 8]
  }
  const out = new Uint8Array(64)
  for (let i = 0; i < 8; i += 1)
    for (let byte = 0; byte < 8; byte += 1)
      out[i * 8 + byte] = Number((h[i] >> BigInt(byte * 8)) & 0xffn)
  return out
}

// --- SS58 ----------------------------------------------------------------

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

export function base58Encode(bytes: Uint8Array): string {
  let value = 0n
  for (const byte of bytes) value = (value << 8n) | BigInt(byte)
  let out = ""
  while (value > 0n) {
    out = BASE58_ALPHABET[Number(value % 58n)] + out
    value /= 58n
  }
  for (const byte of bytes) {
    if (byte !== 0) break
    out = `1${out}`
  }
  return out
}

const SS58_PREIMAGE = new TextEncoder().encode("SS58PRE")

/**
 * The SS58 address of a 32-byte public key, as backend walletsig
 * EncodeAddress: base58(prefix || key || blake2b512("SS58PRE" || prefix ||
 * key)[0..2]). Only the one-byte prefixes (below 64) are needed here.
 */
export function ss58Encode(
  publicKey: Uint8Array,
  prefix: number = BITTENSOR_SS58_PREFIX
): string {
  if (publicKey.length !== 32) throw new Error("ss58: key must be 32 bytes")
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 63)
    throw new Error("ss58: only one-byte prefixes are supported")
  const body = new Uint8Array(33)
  body[0] = prefix
  body.set(publicKey, 1)
  const preimage = new Uint8Array(SS58_PREIMAGE.length + body.length)
  preimage.set(SS58_PREIMAGE)
  preimage.set(body, SS58_PREIMAGE.length)
  const checksum = blake2b512(preimage).subarray(0, 2)
  const raw = new Uint8Array(35)
  raw.set(body)
  raw.set(checksum, 33)
  return base58Encode(raw)
}

// --- ed25519 -------------------------------------------------------------

// PKCS#8 wrapping of a raw 32-byte Ed25519 seed (RFC 8410).
const PKCS8_ED25519_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex"
)

function privateKeyFromSeed(seed: Uint8Array): KeyObject {
  if (seed.length !== 32) throw new LocalWalletError("failed")
  return createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(seed)]),
    format: "der",
    type: "pkcs8",
  })
}

export function ed25519PublicKey(seed: Uint8Array): Uint8Array {
  const spki = createPublicKey(privateKeyFromSeed(seed)).export({
    format: "der",
    type: "spki",
  })
  return new Uint8Array(spki.subarray(spki.length - 32))
}

/** An Ed25519 signature over exactly these bytes. */
export function ed25519Sign(seed: Uint8Array, message: Uint8Array): Uint8Array {
  return new Uint8Array(
    signWithKey(null, Buffer.from(message), privateKeyFromSeed(seed))
  )
}

// --- the challenge guard -------------------------------------------------

const MAX_CHALLENGE_LENGTH = 640

/**
 * Whether `message` is a Ditto sign-in challenge for `address`, in the shape
 * backend walletsig Challenge.Message builds:
 *
 *   Sign in to Ditto (<domain>) as <address> | purpose: sign-in | chain: … |
 *   nonce: … | expires: … | no transaction, no fee
 *
 * One line, this key's address, the sign-in purpose, and the no-fee tail.
 * Anything else (another purpose, another key, a transaction payload) is
 * refused, so the renderer cannot make this key sign arbitrary bytes.
 */
const SIGN_IN_CHALLENGE_DOMAIN = /^[A-Za-z0-9.:-]{1,128}$/
const SIGN_IN_CHALLENGE_CHAIN = /^[A-Za-z0-9:_-]{1,80}$/
const SIGN_IN_CHALLENGE_NONCE = /^[A-Za-z0-9_-]{8,128}$/
const SIGN_IN_CHALLENGE_EXPIRES =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/

export function isSignInChallenge(message: unknown, address: string): boolean {
  if (typeof message !== "string") return false
  if (message.length === 0 || message.length > MAX_CHALLENGE_LENGTH)
    return false
  for (let index = 0; index < message.length; index += 1) {
    const code = message.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return false
  }
  const parts = message.split(" | ")
  if (parts.length !== 6) return false
  const [header, purpose, chain, nonce, expires, footer] = parts
  if (purpose !== "purpose: sign-in" || footer !== "no transaction, no fee")
    return false
  if (!header.startsWith("Sign in to Ditto (")) return false
  const marker = `) as ${address}`
  if (!header.endsWith(marker)) return false
  const domain = header.slice("Sign in to Ditto (".length, -marker.length)
  if (!SIGN_IN_CHALLENGE_DOMAIN.test(domain)) return false
  if (
    !chain.startsWith("chain: ") ||
    !SIGN_IN_CHALLENGE_CHAIN.test(chain.slice("chain: ".length))
  )
    return false
  if (
    !nonce.startsWith("nonce: ") ||
    !SIGN_IN_CHALLENGE_NONCE.test(nonce.slice("nonce: ".length))
  )
    return false
  if (
    !expires.startsWith("expires: ") ||
    !SIGN_IN_CHALLENGE_EXPIRES.test(expires.slice("expires: ".length))
  )
    return false
  return true
}

// --- storage -------------------------------------------------------------

type StoredWallet = {
  v: 1
  cryptoType: "ed25519"
  ss58Prefix: number
  address: string
  publicKey: string
  /** base64 of safeStorage.encryptString(hex seed). */
  sealed: string
}

function isStoredWallet(value: unknown): value is StoredWallet {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return (
    record.v === 1 &&
    record.cryptoType === "ed25519" &&
    record.ss58Prefix === BITTENSOR_SS58_PREFIX &&
    typeof record.address === "string" &&
    typeof record.publicKey === "string" &&
    /^[0-9a-f]{64}$/.test(record.publicKey) &&
    typeof record.sealed === "string" &&
    record.sealed.length > 0
  )
}

/** Whether this computer can seal a secret for real. */
export function canSealSecrets(
  cipher: SecretCipher,
  platform: NodeJS.Platform = process.platform
): boolean {
  try {
    if (!cipher.isEncryptionAvailable()) return false
    // On Linux without a keyring, safeStorage "encrypts" with a fixed key.
    // Fail closed when the backend cannot be identified.
    if (platform === "linux") {
      const backend = cipher.getSelectedStorageBackend?.()
      if (!backend || backend === "basic_text" || backend === "unknown")
        return false
    }
    return true
  } catch {
    return false
  }
}

export class LocalWallet {
  readonly file: string

  constructor(
    readonly dir: string,
    private readonly cipher: SecretCipher,
    private readonly platform: NodeJS.Platform = process.platform
  ) {
    this.file = join(dir, LOCAL_WALLET_FILE)
  }

  available(): boolean {
    return canSealSecrets(this.cipher, this.platform)
  }

  /** Whether a key was ever created here. Reads nothing secret. */
  exists(): boolean {
    try {
      lstatSync(this.file)
      return true
    } catch {
      return false
    }
  }

  /** This key's SS58 address, creating the key on first use. */
  address(): string {
    const stored = this.read()
    if (stored) {
      if (ss58Encode(Buffer.from(stored.publicKey, "hex")) !== stored.address)
        throw new LocalWalletError("failed")
      return stored.address
    }
    return this.create().address
  }

  /** 0x-hex Ed25519 signature over the challenge's exact UTF-8 bytes. */
  signChallenge(message: unknown): string {
    const stored = this.read()
    if (!stored) throw new LocalWalletError("missing")
    if (!isSignInChallenge(message, stored.address))
      throw new LocalWalletError("refused")
    const seed = this.unseal(stored)
    try {
      const signature = ed25519Sign(
        seed,
        new TextEncoder().encode(message as string)
      )
      return `0x${Buffer.from(signature).toString("hex")}`
    } finally {
      seed.fill(0)
    }
  }

  private read(): StoredWallet | null {
    let raw: string
    try {
      if (lstatSync(this.file).isSymbolicLink())
        throw new LocalWalletError("failed")
      raw = readFileSync(this.file, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null
      if (error instanceof LocalWalletError) throw error
      throw new LocalWalletError("failed")
    }
    // A key that exists but cannot be read is never replaced: it may be the
    // only way into someone's account.
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new LocalWalletError("failed")
    }
    if (!isStoredWallet(parsed)) throw new LocalWalletError("failed")
    return parsed
  }

  private unseal(stored: StoredWallet): Uint8Array {
    if (!this.available()) throw new LocalWalletError("unavailable")
    let hex: string
    try {
      hex = this.cipher.decryptString(Buffer.from(stored.sealed, "base64"))
    } catch {
      throw new LocalWalletError("failed")
    }
    if (!/^[0-9a-f]{64}$/.test(hex)) throw new LocalWalletError("failed")
    const seed = new Uint8Array(Buffer.from(hex, "hex"))
    const publicKey = ed25519PublicKey(seed)
    if (
      Buffer.from(publicKey).toString("hex") !== stored.publicKey ||
      ss58Encode(publicKey) !== stored.address
    ) {
      seed.fill(0)
      throw new LocalWalletError("failed")
    }
    return seed
  }

  private create(): StoredWallet {
    // Never write a key this computer cannot seal: no plaintext fallback.
    if (!this.available()) throw new LocalWalletError("unavailable")
    const seed = new Uint8Array(randomBytes(32))
    try {
      const publicKey = ed25519PublicKey(seed)
      const sealed = this.cipher
        .encryptString(Buffer.from(seed).toString("hex"))
        .toString("base64")
      const stored: StoredWallet = {
        v: 1,
        cryptoType: "ed25519",
        ss58Prefix: BITTENSOR_SS58_PREFIX,
        address: ss58Encode(publicKey),
        publicKey: Buffer.from(publicKey).toString("hex"),
        sealed,
      }
      this.write(stored)
      return stored
    } finally {
      seed.fill(0)
    }
  }

  private write(stored: StoredWallet): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    // A symlinked directory could redirect the key somewhere else.
    if (lstatSync(this.dir).isSymbolicLink())
      throw new LocalWalletError("failed")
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
  }
}

/**
 * Whether this launch is the first on this computer: Chromium has not yet
 * written local storage for any page under userData. Read once, before any
 * window loads, so an update or a relaunch is never mistaken for a fresh
 * install.
 */
export function isFreshInstall(userDataDir: string): boolean {
  return !["Local Storage", "IndexedDB", "window-state.json"].some((name) =>
    existsSync(join(userDataDir, name))
  )
}

type LocalWalletResult =
  | { ok: true; value: unknown }
  | { ok: false; code: LocalWalletErrorCode | "unauthorized" }

interface LocalWalletOptions {
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isQuitting: () => boolean
  logError: (message: string, error?: unknown) => void
  /** Tests: the secret store and the fresh-install answer. */
  cipher?: SecretCipher
  freshInstall?: boolean
}

export function registerLocalWallet(options: LocalWalletOptions): void {
  const freshInstall =
    options.freshInstall ?? isFreshInstall(app.getPath("userData"))
  let wallet: LocalWallet | undefined
  const getWallet = () =>
    (wallet ??= new LocalWallet(
      join(app.getPath("userData"), LOCAL_WALLET_DIR),
      options.cipher ?? safeStorage
    ))

  ipcMain.handle(
    LOCAL_WALLET_CHANNEL,
    (event, method: unknown, ...args: unknown[]): LocalWalletResult => {
      if (options.isQuitting() || !options.trustedSender(event))
        return { ok: false, code: "unauthorized" }
      try {
        const local = getWallet()
        switch (method) {
          case "status":
            return {
              ok: true,
              value: {
                available: local.available(),
                hasWallet: local.exists(),
                freshInstall,
              },
            }
          case "address":
            return { ok: true, value: local.address() }
          case "sign-challenge":
            if (!local.available()) return { ok: false, code: "unavailable" }
            return { ok: true, value: local.signChallenge(args[0]) }
          default:
            return { ok: false, code: "unauthorized" }
        }
      } catch (error) {
        if (error instanceof LocalWalletError) {
          if (error.code !== "refused")
            options.logError(`Local Bittensor wallet: ${error.code}`)
          return { ok: false, code: error.code }
        }
        options.logError("Local Bittensor wallet failed", error)
        return { ok: false, code: "failed" }
      }
    }
  )
}
