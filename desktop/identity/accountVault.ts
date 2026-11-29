import { createHash, randomUUID } from "node:crypto"
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

/** The subset of Electron's safeStorage the vault needs; tests pass a fake. */
export interface SecretCipher {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

/** Non-secret, per-account desktop settings. Secrets live in `secrets`. */
export interface AccountSettings {
  deviceNetworkEnabled?: boolean
  hostId?: string | null
  tailnet?: {
    enrolled: boolean
    servePort: number
  }
}

// Firebase uids are 28 characters; leave room for other providers' ids.
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,128}$/

export function isAccountId(value: unknown): value is string {
  return typeof value === "string" && ACCOUNT_ID.test(value)
}

/**
 * Per-account desktop storage (DITTO-1607 boundary): each Ditto account gets
 * its own directory, named by a hash of its uid, holding its encrypted device
 * key, encrypted pairing secrets and plain settings. Nothing is shared between
 * accounts, and signing an account out removes its directory outright.
 *
 * Secret values are encrypted with the OS keychain (safeStorage) and are never
 * returned by any method that the IPC layer forwards to the renderer.
 */
export class AccountVault {
  readonly root: string

  constructor(
    root: string,
    private readonly cipher: SecretCipher
  ) {
    mkdirSync(join(root, "accounts"), { recursive: true, mode: 0o700 })
    this.root = root
  }

  scopeDir(uid: string): string {
    if (!isAccountId(uid)) throw new Error("Invalid Ditto account.")
    const scope = createHash("sha256")
      .update(`ditto-desktop-account:${uid}`)
      .digest("hex")
      .slice(0, 32)
    return join(this.root, "accounts", scope)
  }

  /** A private per-account directory (for example the CLI's config or tailnet uploads). */
  privateDir(uid: string, name: "cli" | "tailnet-uploads"): string {
    const dir = join(this.scopeDir(uid), name)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return dir
  }

  hasKey(uid: string): boolean {
    return this.readKey(uid) !== null
  }

  readKey(uid: string): string | null {
    const record = this.readSecrets(uid)
    return typeof record.key === "string" ? record.key : null
  }

  saveKey(uid: string, key: string, apiBase: string): void {
    if (!key.startsWith("ditto_mcp_"))
      throw new Error("Ditto returned an unexpected device key.")
    this.writeSecrets(uid, { ...this.readSecrets(uid), key, apiBase })
  }

  readSecret(uid: string, name: string): string | null {
    const value = this.readSecrets(uid)[`secret:${name}`]
    return typeof value === "string" ? value : null
  }

  writeSecret(uid: string, name: string, value: string | null): void {
    const record = this.readSecrets(uid)
    if (value === null) delete record[`secret:${name}`]
    else record[`secret:${name}`] = value
    this.writeSecrets(uid, record)
  }

  readSettings(uid: string): AccountSettings {
    try {
      const value = JSON.parse(
        readFileSync(join(this.scopeDir(uid), "settings.json"), "utf8")
      )
      return value && typeof value === "object" ? value : {}
    } catch {
      return {}
    }
  }

  updateSettings(
    uid: string,
    patch: Partial<AccountSettings>
  ): AccountSettings {
    const next = { ...this.readSettings(uid), ...patch }
    this.atomicWrite(join(this.ensureScope(uid), "settings.json"), next)
    return next
  }

  /** Removes everything this account stored on this computer. */
  clear(uid: string): void {
    rmSync(this.scopeDir(uid), { recursive: true, force: true })
  }

  private ensureScope(uid: string): string {
    const dir = this.scopeDir(uid)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    // A symlinked scope could redirect one account's secrets elsewhere.
    if (lstatSync(dir).isSymbolicLink())
      throw new Error("Desktop account storage is not a directory.")
    chmodSync(dir, 0o700)
    return dir
  }

  private readSecrets(uid: string): Record<string, string> {
    let encoded: { v?: number; data?: string }
    try {
      encoded = JSON.parse(
        readFileSync(join(this.scopeDir(uid), "account.json"), "utf8")
      )
    } catch {
      return {}
    }
    if (encoded?.v !== 1 || typeof encoded.data !== "string") return {}
    if (!this.cipher.isEncryptionAvailable()) return {}
    try {
      const record = JSON.parse(
        this.cipher.decryptString(Buffer.from(encoded.data, "base64"))
      )
      // The uid is inside the ciphertext, so a file copied between scopes
      // cannot be read as another account's key.
      if (record?.uid !== uid) return {}
      return record.values && typeof record.values === "object"
        ? record.values
        : {}
    } catch {
      return {}
    }
  }

  private writeSecrets(uid: string, values: Record<string, string>): void {
    if (!this.cipher.isEncryptionAvailable())
      throw new Error("This computer's keychain encryption is unavailable.")
    const data = this.cipher
      .encryptString(JSON.stringify({ uid, values }))
      .toString("base64")
    this.atomicWrite(join(this.ensureScope(uid), "account.json"), {
      v: 1,
      data,
    })
  }

  private atomicWrite(file: string, value: unknown): void {
    const temporary = `${file}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 })
      renameSync(temporary, file)
    } finally {
      rmSync(temporary, { force: true })
    }
  }
}

/** Removes Ditto device keys and bearer tokens from text bound for logs or the renderer. */
export function redactSecrets(text: string): string {
  return text
    .replace(/ditto_mcp_[A-Za-z0-9_-]+/g, "ditto_mcp_[redacted]")
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[redacted]")
    .replace(/([#?&]token=)[^&\s]+/gi, "$1[redacted]")
    .replace(/tskey-[A-Za-z0-9-]+/g, "tskey-[redacted]")
}
