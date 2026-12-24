import { execFile, execFileSync } from "node:child_process"
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  generateKeyPairSync,
} from "node:crypto"
import { existsSync } from "node:fs"
import type { AccountVault } from "./accountVault"

export type DeviceKeyAlg = "ed25519" | "p256"
export type DeviceKeyStorage = "secure_enclave" | "keychain"

export interface DevicePublicKeyInfo {
  keyAlg: DeviceKeyAlg
  /** Standard base64 raw public key (32B for ed25519, 65B uncompressed X9.62 for p256). */
  publicKey: string
  /** Canonical "sha256:<64-hex>" fingerprint matching backend hostbridge.KeyFingerprint. */
  fingerprint: string
  storage: DeviceKeyStorage
}

export interface SecureEnclaveHelper {
  ensure(tag: string): { keyAlg: "p256"; publicKey: string } | null
  ensureAsync?(
    tag: string
  ): Promise<{ keyAlg: "p256"; publicKey: string } | null>
  sign(tag: string, challenge: string): string | null
  signAsync?(tag: string, challenge: string): Promise<string | null>
  remove(tag: string): void
  removeAsync?(tag: string): Promise<void>
}

const SECRET_NAME = "device-key-v1"
const ED25519_SPKI_PREFIX_LEN = 12 // ASN.1 SPKI header before raw 32-byte Ed25519 key
const HOST_AUTH_CHALLENGE_RE =
  /^ditto-host-auth-v1\nhost:[0-9a-f-]{36}\nnonce:[A-Za-z0-9_-]{16,128}\npurpose:(?:hostbridge|desktop_egress|desktop_computer)\nts:\d{10,12}$/i

interface StoredDeviceKeyRecord {
  v: 1
  storage: DeviceKeyStorage
  keyAlg: DeviceKeyAlg
  publicKey: string
  /** Only set for storage === "keychain" (PKCS#8 DER base64). Never stored for SE keys. */
  privateKeyDer?: string
  /** Only set for storage === "secure_enclave". */
  seTag?: string
}

/**
 * Validates that a challenge string matches the exact Ditto host authentication
 * format before signing with the per-device private key. Prevents the signing
 * primitive from being repurposed as an arbitrary-message oracle.
 */
export function isValidHostAuthChallenge(
  challenge: unknown
): challenge is string {
  return (
    typeof challenge === "string" &&
    challenge.length <= 512 &&
    HOST_AUTH_CHALLENGE_RE.test(challenge)
  )
}

/**
 * Computes the canonical SHA-256 fingerprint ("sha256:<64-hex>") matching
 * backend `hostbridge.KeyFingerprint(alg, pubBytes)`.
 */
export function computeKeyFingerprint(
  keyAlg: DeviceKeyAlg,
  publicKeyBase64: string
): string {
  const pubBytes = Buffer.from(publicKeyBase64, "base64")
  const digest = createHash("sha256")
    .update(`${keyAlg}:`)
    .update(pubBytes)
    .digest("hex")
  return `sha256:${digest}`
}

function accountTag(uid: string): string {
  return createHash("sha256")
    .update(`ditto-device-key:${uid}`)
    .digest("hex")
    .slice(0, 32)
}

/**
 * Wraps the optional macOS Secure Enclave Swift helper binary when bundled on
 * darwin. Unsigned builds gracefully return null so DeviceKeyStore falls back
 * to Ed25519 sealed in AccountVault (macOS Keychain via safeStorage).
 */
export function createMacOSSecureEnclaveHelper(
  binaryPath: string | null | undefined
): SecureEnclaveHelper | null {
  if (process.platform !== "darwin" || !binaryPath || !existsSync(binaryPath)) {
    return null
  }
  const run = (
    args: string[],
    input?: string
  ): Record<string, unknown> | null => {
    try {
      const stdout = execFileSync(binaryPath, args, {
        input,
        encoding: "utf8",
        timeout: 5000,
        stdio: ["pipe", "pipe", "ignore"],
      })
      const parsed = JSON.parse(stdout.trim())
      return parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null
    } catch {
      return null
    }
  }
  const runAsync = (
    args: string[],
    input?: string
  ): Promise<Record<string, unknown> | null> =>
    new Promise((resolve) => {
      const child = execFile(
        binaryPath,
        args,
        { encoding: "utf8", timeout: 5000 },
        (err, stdout) => {
          if (err) {
            resolve(null)
            return
          }
          try {
            const parsed = JSON.parse(stdout.trim())
            resolve(
              parsed && typeof parsed === "object"
                ? (parsed as Record<string, unknown>)
                : null
            )
          } catch {
            resolve(null)
          }
        }
      )
      if (input !== undefined) {
        child.stdin?.end(input, "utf8")
      } else {
        child.stdin?.end()
      }
    })
  const parseEnsureResult = (
    res: Record<string, unknown> | null
  ): { keyAlg: "p256"; publicKey: string } | null => {
    if (res?.keyAlg === "p256" && typeof res.publicKey === "string") {
      const raw = Buffer.from(res.publicKey, "base64")
      if (raw.length === 65 && raw[0] === 0x04) {
        return { keyAlg: "p256", publicKey: res.publicKey }
      }
    }
    return null
  }
  return {
    ensure(tag: string) {
      return parseEnsureResult(run(["ensure", tag]))
    },
    async ensureAsync(tag: string) {
      return parseEnsureResult(await runAsync(["ensure", tag]))
    },
    sign(tag: string, challenge: string) {
      const res = run(["sign", tag], challenge)
      return typeof res?.signature === "string" ? res.signature : null
    },
    async signAsync(tag: string, challenge: string) {
      const res = await runAsync(["sign", tag], challenge)
      return typeof res?.signature === "string" ? res.signature : null
    },
    remove(tag: string) {
      run(["delete", tag])
    },
    async removeAsync(tag: string) {
      await runAsync(["delete", tag])
    },
  }
}

/**
 * Per-account, per-device cryptographic keypair store for Ditto Desktop
 * (DITTO-3254). Prefers macOS Secure Enclave P-256 when available and signed,
 * falling back to Ed25519 sealed in AccountVault (Electron safeStorage / OS
 * keychain). Private keys never leave this process or hardware.
 */
export class DeviceKeyStore {
  private readonly opQueue = new Map<string, Promise<void>>()

  constructor(
    private readonly vault: AccountVault,
    private readonly seHelper: SecureEnclaveHelper | null = null
  ) {}

  private serialize<T>(uid: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.opQueue.get(uid) ?? Promise.resolve()
    const run = prev.catch(() => {}).then(fn)
    const tail = run.then(
      () => undefined,
      () => undefined
    )
    this.opQueue.set(uid, tail)
    void tail.finally(() => {
      if (this.opQueue.get(uid) === tail) {
        this.opQueue.delete(uid)
      }
    })
    return run
  }

  private readRecord(uid: string): StoredDeviceKeyRecord | null {
    const raw = this.vault.readSecret(uid, SECRET_NAME)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as Partial<StoredDeviceKeyRecord>
      if (
        parsed?.v !== 1 ||
        (parsed.keyAlg !== "ed25519" && parsed.keyAlg !== "p256") ||
        (parsed.storage !== "secure_enclave" &&
          parsed.storage !== "keychain") ||
        typeof parsed.publicKey !== "string" ||
        !parsed.publicKey
      ) {
        return null
      }
      const publicKeyBytes = Buffer.from(parsed.publicKey, "base64")
      if (publicKeyBytes.toString("base64") !== parsed.publicKey) return null
      if (parsed.storage === "secure_enclave") {
        if (
          parsed.keyAlg !== "p256" ||
          typeof parsed.seTag !== "string" ||
          !parsed.seTag ||
          publicKeyBytes.length !== 65 ||
          publicKeyBytes[0] !== 0x04
        ) {
          return null
        }
        createPublicKey({
          key: Buffer.concat([
            Buffer.from(
              "3059301306072a8648ce3d020106082a8648ce3d030107034200",
              "hex"
            ),
            publicKeyBytes,
          ]),
          format: "der",
          type: "spki",
        })
      } else {
        if (
          parsed.keyAlg !== "ed25519" ||
          typeof parsed.privateKeyDer !== "string" ||
          !parsed.privateKeyDer ||
          publicKeyBytes.length !== 32
        ) {
          return null
        }
        const privateKeyBytes = Buffer.from(parsed.privateKeyDer, "base64")
        if (privateKeyBytes.toString("base64") !== parsed.privateKeyDer) {
          return null
        }
        const privateKey = createPrivateKey({
          key: privateKeyBytes,
          format: "der",
          type: "pkcs8",
        })
        const derivedPublicKey = createPublicKey(privateKey)
        if (derivedPublicKey.asymmetricKeyType !== "ed25519") return null
        const derivedSpki = derivedPublicKey.export({
          format: "der",
          type: "spki",
        })
        if (
          !derivedSpki.subarray(derivedSpki.length - 32).equals(publicKeyBytes)
        ) {
          return null
        }
      }
      return parsed as StoredDeviceKeyRecord
    } catch {
      return null
    }
  }

  private toPublicInfo(rec: StoredDeviceKeyRecord): DevicePublicKeyInfo {
    return {
      keyAlg: rec.keyAlg,
      publicKey: rec.publicKey,
      fingerprint: computeKeyFingerprint(rec.keyAlg, rec.publicKey),
      storage: rec.storage,
    }
  }

  /** Reads public key metadata without generating a key if none exists yet. */
  getKeyInfo(uid: string): DevicePublicKeyInfo | null {
    const rec = this.readRecord(uid)
    return rec ? this.toPublicInfo(rec) : null
  }

  /**
   * Returns the account's device public key, creating one on first call.
   * Tries Secure Enclave P-256 first when available, otherwise generates an
   * Ed25519 keypair and seals its PKCS#8 private key in AccountVault.
   */
  ensureKey(uid: string): DevicePublicKeyInfo {
    const existing = this.readRecord(uid)
    if (existing) {
      if (existing.storage !== "secure_enclave") {
        return this.toPublicInfo(existing)
      }
      // Reconcile restored Secure Enclave records: if the SE helper is present
      // on this Mac, verify the hardware key. Preserve the stored record on
      // transient/operational helper errors (never silently replace an enrolled
      // hardware identity). Only replace if the SE helper is absent on this
      // platform/build, or if the SE hardware minted a different key (meaning
      // the restored record's SE key did not exist on this Mac).
      if (this.seHelper && existing.seTag) {
        const verified = this.seHelper.ensure(existing.seTag)
        if (!verified) {
          throw new Error(
            "Secure Enclave helper could not verify the stored device key."
          )
        }
        if (verified.publicKey === existing.publicKey) {
          return this.toPublicInfo(existing)
        }
        const replaced: StoredDeviceKeyRecord = {
          v: 1,
          storage: "secure_enclave",
          keyAlg: "p256",
          publicKey: verified.publicKey,
          seTag: existing.seTag,
        }
        this.vault.writeSecret(uid, SECRET_NAME, JSON.stringify(replaced))
        return this.toPublicInfo(replaced)
      }
    }

    const tag = accountTag(uid)
    if (this.seHelper) {
      const seKey = this.seHelper.ensure(tag)
      if (seKey) {
        const record: StoredDeviceKeyRecord = {
          v: 1,
          storage: "secure_enclave",
          keyAlg: "p256",
          publicKey: seKey.publicKey,
          seTag: tag,
        }
        this.vault.writeSecret(uid, SECRET_NAME, JSON.stringify(record))
        return this.toPublicInfo(record)
      }
    }

    const { publicKey, privateKey } = generateKeyPairSync("ed25519")
    const spki = publicKey.export({ format: "der", type: "spki" })
    const rawPub = spki.subarray(spki.length - 32)
    if (spki.length < ED25519_SPKI_PREFIX_LEN + 32 || rawPub.length !== 32) {
      throw new Error("Could not extract Ed25519 public key bytes.")
    }
    const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" })
    const record: StoredDeviceKeyRecord = {
      v: 1,
      storage: "keychain",
      keyAlg: "ed25519",
      publicKey: rawPub.toString("base64"),
      privateKeyDer: pkcs8.toString("base64"),
    }
    this.vault.writeSecret(uid, SECRET_NAME, JSON.stringify(record))
    return this.toPublicInfo(record)
  }

  /**
   * Non-blocking variant of ensureKey so Secure Enclave helper calls never
   * block the Electron main process event loop during enrollment. Serialized
   * per uid so a concurrent wipeKeyAsync completes before creating a new key.
   */
  ensureKeyAsync(uid: string): Promise<DevicePublicKeyInfo> {
    return this.serialize(uid, async () => {
      const existing = this.readRecord(uid)
      if (existing) {
        if (existing.storage !== "secure_enclave") {
          return this.toPublicInfo(existing)
        }
        if (this.seHelper && existing.seTag) {
          const verified = this.seHelper.ensureAsync
            ? await this.seHelper.ensureAsync(existing.seTag)
            : this.seHelper.ensure(existing.seTag)
          if (!verified) {
            throw new Error(
              "Secure Enclave helper could not verify the stored device key."
            )
          }
          if (verified.publicKey === existing.publicKey) {
            return this.toPublicInfo(existing)
          }
          const replaced: StoredDeviceKeyRecord = {
            v: 1,
            storage: "secure_enclave",
            keyAlg: "p256",
            publicKey: verified.publicKey,
            seTag: existing.seTag,
          }
          this.vault.writeSecret(uid, SECRET_NAME, JSON.stringify(replaced))
          return this.toPublicInfo(replaced)
        }
      }

      const tag = accountTag(uid)
      if (this.seHelper) {
        const seKey = this.seHelper.ensureAsync
          ? await this.seHelper.ensureAsync(tag)
          : this.seHelper.ensure(tag)
        if (seKey) {
          const record: StoredDeviceKeyRecord = {
            v: 1,
            storage: "secure_enclave",
            keyAlg: "p256",
            publicKey: seKey.publicKey,
            seTag: tag,
          }
          this.vault.writeSecret(uid, SECRET_NAME, JSON.stringify(record))
          return this.toPublicInfo(record)
        }
      }

      return this.ensureKey(uid)
    })
  }

  /**
   * Signs a server-issued Ditto host authentication challenge. Refuses any
   * string that does not match `HOST_AUTH_CHALLENGE_RE`.
   */
  signChallenge(uid: string, challenge: string): string {
    if (!isValidHostAuthChallenge(challenge)) {
      throw new Error("Refusing to sign unrecognized host challenge.")
    }
    const rec = this.readRecord(uid)
    if (!rec) {
      throw new Error("This computer does not have an enrolled device key.")
    }
    if (rec.storage === "secure_enclave") {
      if (!this.seHelper || !rec.seTag) {
        throw new Error("Secure Enclave helper is unavailable for this key.")
      }
      const sig = this.seHelper.sign(rec.seTag, challenge)
      if (!sig) {
        throw new Error("Secure Enclave failed to sign host challenge.")
      }
      return sig
    }
    if (!rec.privateKeyDer) {
      throw new Error("Stored device private key is missing.")
    }
    const keyObj = createPrivateKey({
      key: Buffer.from(rec.privateKeyDer, "base64"),
      format: "der",
      type: "pkcs8",
    })
    // Sanity-check key matches stored public key before signing.
    const derivedSpki = createPublicKey(keyObj).export({
      format: "der",
      type: "spki",
    })
    const derivedRaw = derivedSpki.subarray(derivedSpki.length - 32)
    if (derivedRaw.toString("base64") !== rec.publicKey) {
      throw new Error("Stored device key pair is inconsistent.")
    }
    const sig = cryptoSign(null, Buffer.from(challenge, "utf8"), keyObj)
    return sig.toString("base64")
  }

  /**
   * Non-blocking variant of signChallenge so Secure Enclave helper execution
   * never stalls the Electron main-process event loop.
   */
  async signChallengeAsync(uid: string, challenge: string): Promise<string> {
    if (!isValidHostAuthChallenge(challenge)) {
      throw new Error("Refusing to sign unrecognized host challenge.")
    }
    const rec = this.readRecord(uid)
    if (!rec) {
      throw new Error("This computer does not have an enrolled device key.")
    }
    if (rec.storage === "secure_enclave") {
      if (!this.seHelper || !rec.seTag) {
        throw new Error("Secure Enclave helper is unavailable for this key.")
      }
      const sig = this.seHelper.signAsync
        ? await this.seHelper.signAsync(rec.seTag, challenge)
        : this.seHelper.sign(rec.seTag, challenge)
      if (!sig) {
        throw new Error("Secure Enclave failed to sign host challenge.")
      }
      return sig
    }
    return this.signChallenge(uid, challenge)
  }

  /**
   * Permanently wipes this account's device keypair (invoked on revocation or
   * unlink). Safe to call even if no key exists.
   */
  wipeKey(uid: string): void {
    const rec = this.readRecord(uid)
    if (rec?.storage === "secure_enclave" && rec.seTag) {
      try {
        this.seHelper?.remove(rec.seTag)
      } catch {
        /* Best effort SE cleanup. */
      }
    }
    try {
      this.vault.writeSecret(uid, SECRET_NAME, null)
    } catch {
      /* Vault may already be cleared or unavailable during teardown. */
    }
  }

  /**
   * Non-blocking variant of wipeKey: clears the vault entry and removes the
   * Secure Enclave key inside the per-uid serialized queue so a concurrent
   * ensureKeyAsync and wipeKeyAsync cannot interleave vault reads/writes or
   * hardware key deletion.
   */
  wipeKeyAsync(uid: string): Promise<void> {
    return this.serialize(uid, async () => {
      const rec = this.readRecord(uid)
      try {
        this.vault.writeSecret(uid, SECRET_NAME, null)
      } catch {
        /* Vault may already be cleared or unavailable during teardown. */
      }
      if (rec?.storage === "secure_enclave" && rec.seTag) {
        try {
          if (this.seHelper?.removeAsync) {
            await this.seHelper.removeAsync(rec.seTag)
          } else {
            this.seHelper?.remove(rec.seTag)
          }
        } catch {
          /* Best effort SE cleanup. */
        }
      }
    })
  }
}
