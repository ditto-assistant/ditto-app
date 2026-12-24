/**
 * Sovereign Memory client crypto (DITTO-3566).
 *
 * Everything here runs on the user's device. The Local-First Root Key
 * (LFRK), the passphrase, the recovery code and the passkey PRF output never
 * leave this module except as AES-256-GCM ciphertext. Ditto's relay stores
 * wrapped keybags, public keys and signed rosters, and nothing it holds can
 * decrypt a memory.
 *
 * Every construction the relay or another client must reproduce follows the
 * backend's reference (`pkg/services/sovereignsync/sovereigncrypto`): context
 * strings are `bind()`-encoded, root wraps are `nonce || AES-256-GCM`, and the
 * root-derived keys use the same `ditto-e2ee-*` HKDF labels. The golden
 * vectors in `crypto.vectors.test.ts` come from that Go code.
 *
 * Primitives (all WebCrypto except Argon2id):
 *   AES-256-GCM      key wraps and envelope bodies
 *   HKDF-SHA256      every derived key, with a distinct `ditto-sovereign-*` label
 *   Ed25519          device and root-identity signatures
 *   X25519           HPKE (RFC 9180) key agreement for epoch keys and quorum shares
 *   Argon2id         passphrase KEK (`@noble/hashes`), PBKDF2-SHA256 fallback
 *   WebAuthn PRF     passkey KEK (`extensions.prf`), see `@/lib/webauthn`
 */
import { parseRecoveryScan } from "@/lib/vaultRecoveryScanner"
import {
  alloc,
  Base64Error,
  bind,
  type Bytes,
  concat,
  copyBytes,
  fromB64,
  fromB64u,
  fromHex,
  randomBytes,
  toHex,
  u16be,
  u32be,
  utf8,
  zeroize,
} from "./bytes"
import { MAX_ARGON2_PASSES } from "./kdfParams"

const subtle = () => {
  const value = globalThis.crypto?.subtle
  if (!value) throw new SovereignCryptoError("crypto_unavailable")
  return value
}

export type SovereignCryptoErrorCode =
  | "crypto_unavailable"
  | "unwrap_failed"
  | "invalid_recovery_code"
  | "passphrase_too_short"
  | "kdf_params_rejected"
  | "prf_unavailable"
  | "bad_key_length"

/** Machine-readable failure. UI maps `code` to copy; `message` is never shown. */
export class SovereignCryptoError extends Error {
  constructor(
    readonly code: SovereignCryptoErrorCode,
    message: string = code
  ) {
    super(message)
    this.name = "SovereignCryptoError"
  }
}

export const KEY_BYTES = 32
export const NONCE_BYTES = 12

// ---------------------------------------------------------------------------
// HMAC, HKDF (RFC 5869)
// ---------------------------------------------------------------------------

export async function hmacSha256(key: Bytes, data: Bytes): Promise<Bytes> {
  const k = await subtle().importKey(
    "raw",
    key.length ? key : alloc(32),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  )
  return copyBytes(await subtle().sign("HMAC", k, data))
}

export async function sha256(data: Bytes): Promise<Bytes> {
  return copyBytes(await subtle().digest("SHA-256", data))
}

/** HKDF-Extract. An empty salt is HashLen zero bytes, as RFC 5869 says. */
export const hkdfExtract = (salt: Bytes, ikm: Bytes) =>
  hmacSha256(salt.length ? salt : alloc(32), ikm)

/** HKDF-Expand. */
export async function hkdfExpand(
  prk: Bytes,
  info: Bytes,
  length: number
): Promise<Bytes> {
  if (length > 255 * 32) throw new SovereignCryptoError("bad_key_length")
  const out = alloc(length)
  let previous = alloc(0)
  let offset = 0
  for (let counter = 1; offset < length; counter++) {
    previous = await hmacSha256(
      prk,
      concat(previous, info, Uint8Array.of(counter))
    )
    if (previous.length !== 32)
      throw new SovereignCryptoError("crypto_unavailable")
    out.set(previous.subarray(0, Math.min(32, length - offset)), offset)
    offset += previous.length
  }
  return out
}

export async function hkdf(
  ikm: Bytes,
  salt: Bytes,
  info: Bytes | string,
  length = KEY_BYTES
): Promise<Bytes> {
  const prk = await hkdfExtract(salt, ikm)
  try {
    return await hkdfExpand(
      prk,
      typeof info === "string" ? utf8(info) : info,
      length
    )
  } finally {
    zeroize(prk)
  }
}

// ---------------------------------------------------------------------------
// AES-256-GCM
// ---------------------------------------------------------------------------

async function aesKey(raw: Bytes, usage: KeyUsage[]): Promise<CryptoKey> {
  if (raw.length !== 16 && raw.length !== 32)
    throw new SovereignCryptoError("bad_key_length")
  return subtle().importKey("raw", raw, { name: "AES-GCM" }, false, usage)
}

export async function aesGcmSeal(
  key: Bytes | CryptoKey,
  plaintext: Bytes,
  aad: Bytes,
  nonce: Bytes = randomBytes(NONCE_BYTES)
): Promise<{ nonce: Bytes; ciphertext: Bytes }> {
  const k = ArrayBuffer.isView(key)
    ? await aesKey(key as Bytes, ["encrypt"])
    : (key as CryptoKey)
  const ciphertext = copyBytes(
    await subtle().encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
      k,
      plaintext
    )
  )
  return { nonce, ciphertext }
}

/** Throws `unwrap_failed` on any tag mismatch (wrong key, AAD or ciphertext). */
export async function aesGcmOpen(
  key: Bytes | CryptoKey,
  nonce: Bytes,
  ciphertext: Bytes,
  aad: Bytes
): Promise<Bytes> {
  const k = ArrayBuffer.isView(key)
    ? await aesKey(key as Bytes, ["decrypt"])
    : (key as CryptoKey)
  try {
    return copyBytes(
      await subtle().decrypt(
        { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
        k,
        ciphertext
      )
    )
  } catch {
    throw new SovereignCryptoError("unwrap_failed")
  }
}

// ---------------------------------------------------------------------------
// Root key wraps (one per unlock factor)
// ---------------------------------------------------------------------------

export type FactorKind = "passkey_prf" | "passphrase" | "recovery"

export const generateRootKey = (): Bytes => randomBytes(KEY_BYTES)

/** AAD = Bind("dse1-root", userId, factorKind, u32(rootVersion)). */
export const rootWrapAAD = (
  uid: string,
  factor: FactorKind,
  rootVersion: number
): Bytes => bind("dse1-root", utf8(uid), utf8(factor), u32be(rootVersion))

/** `nonce || AES-256-GCM(kek, key, aad)`, the relay's opaque wrapping blob. */
export async function wrapRoot(
  kek: Bytes,
  key: Bytes,
  aad: Bytes
): Promise<Bytes> {
  const { nonce, ciphertext } = await aesGcmSeal(kek, key, aad)
  return concat(nonce, ciphertext)
}

/**
 * Open a `wrapRoot` blob, given as bytes or as the relay's base64 string.
 * Every failure, including malformed base64 from the relay, is the typed
 * `unwrap_failed`.
 */
export async function unwrapRoot(
  kek: Bytes,
  wrapped: Bytes | string,
  aad: Bytes
): Promise<Bytes> {
  let blob: Bytes
  try {
    blob = typeof wrapped === "string" ? fromB64(wrapped) : wrapped
  } catch (error) {
    if (error instanceof Base64Error)
      throw new SovereignCryptoError("unwrap_failed")
    throw error
  }
  if (blob.length < NONCE_BYTES + 16)
    throw new SovereignCryptoError("unwrap_failed")
  const key = await aesGcmOpen(
    kek,
    blob.subarray(0, NONCE_BYTES),
    blob.subarray(NONCE_BYTES),
    aad
  )
  if (key.length !== KEY_BYTES) throw new SovereignCryptoError("unwrap_failed")
  return key
}

// ---------------------------------------------------------------------------
// Passphrase KEK: Argon2id, PBKDF2-SHA256 fallback
// ---------------------------------------------------------------------------

/**
 * Passphrase stretching parameters, stored in the keybag's `kdfParams` JSON.
 * The salt travels separately as the relay's `passphraseSalt` bytes.
 */
export type PassphraseKdf =
  | { kind: "argon2id"; t: number; m: number; p: number }
  | { kind: "pbkdf2-sha256"; iterations: number }

/** RFC 9106 second recommendation, as in the design doc: t=3, m=64 MiB, p=2. */
export const ARGON2ID_DEFAULTS = { t: 3, m: 65_536, p: 2 } as const
export const PBKDF2_ITERATIONS = 600_000
export const MIN_PASSPHRASE_LENGTH = 12
/** Refuse server-supplied params that would exhaust the device (1 GiB). */
const MAX_ARGON2_KIB = 1_048_576

export const PASSPHRASE_SALT_BYTES = 16

export function newPassphraseKdf(
  kind: PassphraseKdf["kind"] = "argon2id"
): PassphraseKdf {
  return kind === "argon2id"
    ? { kind, ...ARGON2ID_DEFAULTS }
    : { kind, iterations: PBKDF2_ITERATIONS }
}

function checkKdf(params: PassphraseKdf) {
  if (params.kind === "argon2id") {
    if (
      !Number.isSafeInteger(params.t) ||
      params.t > MAX_ARGON2_PASSES ||
      params.t < 1 ||
      params.p < 1 ||
      params.m < 8 * params.p ||
      params.m > MAX_ARGON2_KIB
    )
      throw new SovereignCryptoError("kdf_params_rejected")
  } else if (params.iterations < 100_000 || params.iterations > 10_000_000) {
    throw new SovereignCryptoError("kdf_params_rejected")
  }
}

export async function derivePassphraseKek(
  passphrase: string,
  params: PassphraseKdf,
  salt: Bytes,
  uid: string
): Promise<Bytes> {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH)
    throw new SovereignCryptoError("passphrase_too_short")
  checkKdf(params)
  if (salt.length < 16 || salt.length > 64)
    throw new SovereignCryptoError("kdf_params_rejected")
  const secret = utf8(passphrase.normalize("NFKC"))
  try {
    let stretched: Bytes
    if (params.kind === "argon2id") {
      const { argon2idAsync } = await import("@noble/hashes/argon2")
      stretched = copyBytes(
        await argon2idAsync(secret, salt, {
          t: params.t,
          m: params.m,
          p: params.p,
          dkLen: KEY_BYTES,
        })
      )
    } else {
      const base = await subtle().importKey("raw", secret, "PBKDF2", false, [
        "deriveBits",
      ])
      stretched = copyBytes(
        await subtle().deriveBits(
          {
            name: "PBKDF2",
            hash: "SHA-256",
            salt,
            iterations: params.iterations,
          },
          base,
          256
        )
      )
    }
    try {
      return await hkdf(
        stretched,
        utf8("ditto-sovereign-passphrase-v1"),
        `ditto-sovereign-passphrase-kek-v1|${uid}`
      )
    } finally {
      zeroize(stretched)
    }
  } finally {
    zeroize(secret)
  }
}

/**
 * Argon2id first. A device that cannot allocate 64 MiB (old phones, some
 * WebViews; a `RangeError` from the allocation) falls back to PBKDF2 and
 * records that choice in the keybag.
 */
export async function derivePassphraseKekWithFallback(
  passphrase: string,
  uid: string
): Promise<{ kek: Bytes; params: PassphraseKdf; salt: Bytes }> {
  const salt = randomBytes(PASSPHRASE_SALT_BYTES)
  const argon = newPassphraseKdf("argon2id")
  try {
    return {
      kek: await derivePassphraseKek(passphrase, argon, salt, uid),
      params: argon,
      salt,
    }
  } catch (error) {
    // Only a device that cannot allocate Argon2id's memory falls back. Any
    // other failure (a module that did not load, a bad input) is surfaced,
    // never silently traded for the weaker KDF.
    if (!(error instanceof RangeError)) throw error
    const pbkdf2 = newPassphraseKdf("pbkdf2-sha256")
    return {
      kek: await derivePassphraseKek(passphrase, pbkdf2, salt, uid),
      params: pbkdf2,
      salt,
    }
  }
}

// ---------------------------------------------------------------------------
// Recovery code (Ditto Vault Recovery PDF): 256 bits, `ditto_rec_` + 64 hex
// ---------------------------------------------------------------------------

export const generateRecoveryCode = (): string =>
  `ditto_rec_${toHex(randomBytes(32))}`

/**
 * The relay reference's `RecoveryKEK`: SHA-256("ditto-e2ee-recovery-v1" ||
 * code). The code is canonicalised first (trimmed, `ditto_rec_` + 64 hex), and
 * the account is bound by the wrap's AAD.
 */
export async function deriveRecoveryKek(code: string): Promise<Bytes> {
  const parsed = parseRecoveryScan(code)
  if (!parsed) throw new SovereignCryptoError("invalid_recovery_code")
  const input = utf8(`ditto-e2ee-recovery-v1${parsed}`)
  try {
    return await sha256(input)
  } finally {
    zeroize(input)
  }
}

// ---------------------------------------------------------------------------
// Passkey PRF KEK
// ---------------------------------------------------------------------------

/** The 32-byte PRF output becomes a KEK bound to this account. */
export async function derivePrfKek(
  prfOutput: Bytes,
  uid: string
): Promise<Bytes> {
  if (prfOutput.length < 32) throw new SovereignCryptoError("prf_unavailable")
  return hkdf(
    prfOutput,
    utf8("ditto-sovereign-prf-v1"),
    `ditto-sovereign-prf-kek-v1|${uid}`
  )
}

// ---------------------------------------------------------------------------
// Ed25519 / X25519
// ---------------------------------------------------------------------------

const ED25519_PKCS8 = fromHex("302e020100300506032b657004220420")
const X25519_PKCS8 = fromHex("302e020100300506032b656e04220420")

export interface SigningKeyPair {
  privateKey: CryptoKey
  publicKey: Bytes
}

export interface KemKeyPair {
  privateKey: CryptoKey
  publicKey: Bytes
}

export async function exportRawPublic(key: CryptoKey): Promise<Bytes> {
  return copyBytes(await subtle().exportKey("raw", key))
}

/** A fresh non-extractable Ed25519 signing pair. */
export async function generateSigningKey(): Promise<SigningKeyPair> {
  const pair = (await subtle().generateKey({ name: "Ed25519" }, false, [
    "sign",
    "verify",
  ])) as CryptoKeyPair
  return {
    privateKey: pair.privateKey,
    publicKey: await exportRawPublic(pair.publicKey),
  }
}

/** A fresh non-extractable X25519 key-agreement pair. */
export async function generateKemKey(): Promise<KemKeyPair> {
  const pair = (await subtle().generateKey({ name: "X25519" }, false, [
    "deriveBits",
  ])) as CryptoKeyPair
  return {
    privateKey: pair.privateKey,
    publicKey: await exportRawPublic(pair.publicKey),
  }
}

/**
 * Import a private key from its 32-byte seed. WebCrypto has no "public from
 * private" call, so the key is imported once extractable to read `x` from its
 * JWK, then re-imported non-extractable for use.
 */
async function fromSeed(
  seed: Bytes,
  algorithm: "Ed25519" | "X25519"
): Promise<{ privateKey: CryptoKey; publicKey: Bytes }> {
  if (seed.length !== 32) throw new SovereignCryptoError("bad_key_length")
  const prefix = algorithm === "Ed25519" ? ED25519_PKCS8 : X25519_PKCS8
  const usages: KeyUsage[] = algorithm === "Ed25519" ? ["sign"] : ["deriveBits"]
  const pkcs8 = concat(prefix, seed)
  try {
    const extractable = await subtle().importKey(
      "pkcs8",
      pkcs8,
      { name: algorithm },
      true,
      usages
    )
    const jwk = await subtle().exportKey("jwk", extractable)
    if (!jwk.x) throw new SovereignCryptoError("crypto_unavailable")
    const privateKey = await subtle().importKey(
      "pkcs8",
      pkcs8,
      { name: algorithm },
      false,
      usages
    )
    return { privateKey, publicKey: fromB64u(jwk.x) }
  } finally {
    zeroize(pkcs8)
  }
}

export const ed25519FromSeed = (seed: Bytes): Promise<SigningKeyPair> =>
  fromSeed(seed, "Ed25519")
export const x25519FromSeed = (seed: Bytes): Promise<KemKeyPair> =>
  fromSeed(seed, "X25519")

export async function sign(privateKey: CryptoKey, message: Bytes) {
  return copyBytes(
    await subtle().sign({ name: "Ed25519" }, privateKey, message)
  )
}

export async function verify(
  publicKey: Bytes,
  signature: Bytes,
  message: Bytes
): Promise<boolean> {
  if (publicKey.length !== 32 || signature.length !== 64) return false
  try {
    const key = await subtle().importKey(
      "raw",
      publicKey,
      { name: "Ed25519" },
      false,
      ["verify"]
    )
    return await subtle().verify({ name: "Ed25519" }, key, signature, message)
  } catch {
    return false
  }
}

async function x25519(privateKey: CryptoKey, publicKey: Bytes): Promise<Bytes> {
  const pub = await subtle().importKey(
    "raw",
    publicKey,
    { name: "X25519" },
    false,
    []
  )
  return copyBytes(
    await subtle().deriveBits({ name: "X25519", public: pub }, privateKey, 256)
  )
}

// ---------------------------------------------------------------------------
// Root-derived keys
// ---------------------------------------------------------------------------

export interface RootKeys {
  /** Signs device roster entries and epoch transitions. */
  identity: SigningKeyPair
  /** HMAC key that turns a graph id into an opaque namespace id. */
  metaKey: Bytes
}

/** HKDF salt the relay reference uses for every root-derived key. */
export const ROOT_DERIVE_SALT = "ditto-e2ee-root-derive-v1"

export async function deriveRootKeys(
  lfrk: Bytes,
  uid: string
): Promise<RootKeys> {
  if (lfrk.length !== KEY_BYTES)
    throw new SovereignCryptoError("bad_key_length")
  const prk = await hkdfExtract(utf8(ROOT_DERIVE_SALT), lfrk)
  try {
    const seed = await hkdfExpand(
      prk,
      utf8(`ditto-e2ee-identity-v1|${uid}`),
      32
    )
    const metaKey = await hkdfExpand(
      prk,
      utf8(`ditto-e2ee-nsmeta-v1|${uid}`),
      32
    )
    try {
      return { identity: await ed25519FromSeed(seed), metaKey }
    } finally {
      zeroize(seed)
    }
  } finally {
    zeroize(prk)
  }
}

/** The relay sees `HMAC(metaKey, kgId)` (lowercase hex), never a graph name. */
export async function namespaceId(
  metaKey: Bytes,
  kgId: string
): Promise<string> {
  return toHex(await hmacSha256(metaKey, utf8(kgId)))
}

// ---------------------------------------------------------------------------
// HPKE (RFC 9180) base mode, DHKEM(X25519, HKDF-SHA256), HKDF-SHA256
// ---------------------------------------------------------------------------

export const HPKE_KEM_X25519 = 0x0020
export const HPKE_KDF_SHA256 = 0x0001
export const HPKE_AEAD_AES128GCM = 0x0001
export const HPKE_AEAD_AES256GCM = 0x0002

const HPKE_V1 = utf8("HPKE-v1")
const KEM_SUITE = concat(utf8("KEM"), u16be(HPKE_KEM_X25519))

const labeledExtract = (suite: Bytes, salt: Bytes, label: string, ikm: Bytes) =>
  hkdfExtract(salt, concat(HPKE_V1, suite, utf8(label), ikm))

const labeledExpand = (
  suite: Bytes,
  prk: Bytes,
  label: string,
  info: Bytes,
  length: number
) =>
  hkdfExpand(
    prk,
    concat(u16be(length), HPKE_V1, suite, utf8(label), info),
    length
  )

async function kemSharedSecret(dh: Bytes, enc: Bytes, pkR: Bytes) {
  const prk = await labeledExtract(KEM_SUITE, alloc(0), "eae_prk", dh)
  return labeledExpand(KEM_SUITE, prk, "shared_secret", concat(enc, pkR), 32)
}

async function keySchedule(
  sharedSecret: Bytes,
  info: Bytes,
  aead: number
): Promise<{ key: Bytes; baseNonce: Bytes }> {
  const suite = concat(
    utf8("HPKE"),
    u16be(HPKE_KEM_X25519),
    u16be(HPKE_KDF_SHA256),
    u16be(aead)
  )
  const empty = alloc(0)
  const pskIdHash = await labeledExtract(suite, empty, "psk_id_hash", empty)
  const infoHash = await labeledExtract(suite, empty, "info_hash", info)
  const context = concat(Uint8Array.of(0), pskIdHash, infoHash)
  const secret = await labeledExtract(suite, sharedSecret, "secret", empty)
  const nk = aead === HPKE_AEAD_AES128GCM ? 16 : 32
  const key = await labeledExpand(suite, secret, "key", context, nk)
  const baseNonce = await labeledExpand(
    suite,
    secret,
    "base_nonce",
    context,
    12
  )
  zeroize(secret)
  return { key, baseNonce }
}

export interface HpkeSealed {
  /** Serialized ephemeral X25519 public key (32 bytes). */
  enc: Bytes
  ciphertext: Bytes
}

/** Single-shot HPKE seal (sequence number 0). */
export async function hpkeSeal(
  recipientPublicKey: Bytes,
  info: Bytes,
  aad: Bytes,
  plaintext: Bytes,
  options: { aead?: number; ephemeral?: KemKeyPair } = {}
): Promise<HpkeSealed> {
  const aead = options.aead ?? HPKE_AEAD_AES256GCM
  const ephemeral = options.ephemeral ?? (await generateKemKey())
  const dh = await x25519(ephemeral.privateKey, recipientPublicKey)
  const shared = await kemSharedSecret(
    dh,
    ephemeral.publicKey,
    recipientPublicKey
  )
  const { key, baseNonce } = await keySchedule(shared, info, aead)
  try {
    const { ciphertext } = await aesGcmSeal(key, plaintext, aad, baseNonce)
    return { enc: copyBytes(ephemeral.publicKey), ciphertext }
  } finally {
    zeroize(dh, shared, key)
  }
}

export async function hpkeOpen(
  recipient: KemKeyPair,
  sealed: HpkeSealed,
  info: Bytes,
  aad: Bytes,
  options: { aead?: number } = {}
): Promise<Bytes> {
  const aead = options.aead ?? HPKE_AEAD_AES256GCM
  const enc = sealed.enc
  if (enc.length !== 32) throw new SovereignCryptoError("unwrap_failed")
  let dh: Bytes
  try {
    dh = await x25519(recipient.privateKey, enc)
  } catch {
    throw new SovereignCryptoError("unwrap_failed")
  }
  const shared = await kemSharedSecret(dh, enc, recipient.publicKey)
  const { key, baseNonce } = await keySchedule(shared, info, aead)
  try {
    return await aesGcmOpen(key, baseNonce, sealed.ciphertext, aad)
  } finally {
    zeroize(dh, shared, key)
  }
}

// ---------------------------------------------------------------------------
// Context strings shared with the relay and the MPC brokers
// ---------------------------------------------------------------------------

/** `sovereigncrypto.EpochKeybagInfo`: HPKE info for an epoch key sealed to a device. */
export const epochKeybagInfo = (
  uid: string,
  namespaceId: Bytes,
  epoch: number,
  deviceId: string
): Bytes =>
  bind(
    "ditto-sovereign-ek-v1",
    utf8(uid),
    namespaceId,
    u32be(epoch),
    utf8(deviceId)
  )

/**
 * HPKE info for the `recoveryWrappedEk` blob: an epoch key sealed to the
 * recovery X25519 key, whose private half only the root key can derive.
 *
 * The relay treats this blob as opaque. Its reference client wraps it with a
 * symmetric key derived from the root; this client seals it to a public key
 * instead, so a device can add recovery wraps for a new epoch without holding
 * any secret that would let a later-revoked device open them.
 */
export const epochRecoveryInfo = (
  uid: string,
  namespaceId: Bytes,
  epoch: number
): Bytes =>
  bind("ditto-sovereign-ek-recovery-v1", utf8(uid), namespaceId, u32be(epoch))

/** `sovereigncrypto.MPCShareInfo`: binds a broker share to its quorum and root. */
export const mpcShareInfo = (input: {
  uid: string
  namespaceId: Bytes
  epoch: number
  brokerId: string
  threshold: number
  total: number
  pinnedMeasure: Bytes
  rootIdentityPub: Bytes
}): Bytes =>
  bind(
    "ditto-mpc-share-v1",
    utf8(input.uid),
    input.namespaceId,
    u32be(input.epoch),
    utf8(input.brokerId),
    u32be(input.threshold),
    u32be(input.total),
    input.pinnedMeasure,
    input.rootIdentityPub
  )

/** The recovery X25519 key pair, derivable only from the root key. */
export async function deriveRecoveryKem(
  lfrk: Bytes,
  uid: string
): Promise<KemKeyPair> {
  const seed = await hkdf(
    lfrk,
    utf8(ROOT_DERIVE_SALT),
    `ditto-sovereign-epoch-recovery-kem-v1|${uid}`
  )
  try {
    return await x25519FromSeed(seed)
  } finally {
    zeroize(seed)
  }
}

/** `enc || ciphertext`, the wire form of a single-shot HPKE seal. */
export const hpkeBlob = (sealed: HpkeSealed): Bytes =>
  concat(sealed.enc, sealed.ciphertext)

export function hpkeFromBlob(blob: Bytes): HpkeSealed {
  if (blob.length < 32 + 16) throw new SovereignCryptoError("unwrap_failed")
  return { enc: blob.subarray(0, 32), ciphertext: blob.subarray(32) }
}

/** Decode relay base64; malformed input is the typed `unwrap_failed`. */
export function wireBytes(value: string): Bytes {
  try {
    return fromB64(value)
  } catch {
    throw new SovereignCryptoError("unwrap_failed")
  }
}
