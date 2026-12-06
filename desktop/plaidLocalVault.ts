/**
 * OS keychain-sealed credential & DEK vault for Ditto Desktop's local-first
 * Plaid financial integration.
 *
 * Security invariants:
 * - Uses Electron `safeStorage` + `canSealSecrets` (same boundary as
 *   `localWallet.ts` and `googleMessagesVault.ts`): fails closed when OS
 *   keychain encryption is unavailable or Linux uses `basic_text`.
 * - Seals ALL sensitive Plaid material inside OS keychain ciphertext:
 *   `access_token`, `item_id`, institution label, optional BYO `client_id` /
 *   `secret`, and the 32-byte AES-256-GCM Data Encryption Key (DEK) used to
 *   encrypt the local SQLite database at rest.
 * - Never writes plaintext tokens, item IDs, bank names, or DEK bytes to disk.
 * - Refuses symlinks on both the vault directory and the vault file.
 * - Uses `0o700` directory + `0o600` atomic temp-file write + rename.
 * - Never exposes raw tokens, item IDs, or DEK bytes over IPC or logs.
 */
import { randomBytes, randomUUID } from "node:crypto"
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { canSealSecrets, type SecretCipher } from "./localWallet"

export const PLAID_LOCAL_DIR = "plaid-local"
export const PLAID_LOCAL_VAULT_FILE = "plaid-vault.json"

export type PlaidEnvironment = "sandbox" | "production"

export type PlaidStorageBackend =
  | "macos_keychain"
  | "windows_dpapi"
  | "linux_secret_service"
  | "unavailable"

export interface PlaidByoCredentials {
  readonly clientId: string
  readonly secret: string
}

export interface PlaidSealedConnection {
  /** Opaque local UUID; never a Plaid item_id or bank identifier. */
  readonly connectionId: string
  readonly itemId: string
  readonly accessToken: string
  readonly environment: PlaidEnvironment
  readonly institutionLabel: string
  readonly connectedAt: string
}

export interface PlaidPublicConnectionSummary {
  readonly connectionId: string
  readonly environment: PlaidEnvironment
  readonly connectedAt: string
  readonly hasLabel: boolean
}

interface SealedPlaidVaultPayload {
  /** 32-byte hex AES-256-GCM key used to encrypt the local SQLite store. */
  readonly dataEncryptionKeyHex: string
  readonly connections: readonly PlaidSealedConnection[]
  readonly byoCredentials?: PlaidByoCredentials
}

/**
 * On-disk wrapper contains ZERO bank names, ZERO item IDs, ZERO access tokens,
 * and ZERO DEK material outside the OS-keychain-sealed blob.
 */
interface StoredPlaidVaultEnvelope {
  readonly v: 1
  readonly connectionCount: number
  readonly updatedAt: string
  /** base64 of safeStorage.encryptString(JSON.stringify(SealedPlaidVaultPayload)). */
  readonly sealed: string
}

function isNonEmptyString(value: unknown, maxLen = 512): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLen
}

function isPlaidEnvironment(value: unknown): value is PlaidEnvironment {
  return value === "sandbox" || value === "production"
}

function isSealedConnection(value: unknown): value is PlaidSealedConnection {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    isNonEmptyString(record.connectionId, 128) &&
    isNonEmptyString(record.itemId, 256) &&
    isNonEmptyString(record.accessToken, 512) &&
    isPlaidEnvironment(record.environment) &&
    typeof record.institutionLabel === "string" &&
    record.institutionLabel.length <= 256 &&
    isNonEmptyString(record.connectedAt, 64)
  )
}

function isByoCredentials(value: unknown): value is PlaidByoCredentials {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    isNonEmptyString(record.clientId, 256) &&
    isNonEmptyString(record.secret, 256)
  )
}

function isStoredEnvelope(value: unknown): value is StoredPlaidVaultEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    record.v === 1 &&
    typeof record.connectionCount === "number" &&
    Number.isInteger(record.connectionCount) &&
    record.connectionCount >= 0 &&
    isNonEmptyString(record.updatedAt, 64) &&
    isNonEmptyString(record.sealed, 1024 * 1024)
  )
}

function isValidDekHex(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value)
}

export function detectPlaidStorageBackend(
  cipher: SecretCipher,
  platform: NodeJS.Platform = process.platform
): PlaidStorageBackend {
  if (!canSealSecrets(cipher, platform)) return "unavailable"
  if (platform === "darwin") return "macos_keychain"
  if (platform === "win32") return "windows_dpapi"
  return "linux_secret_service"
}

function assertNotSymlink(path: string): void {
  try {
    if (lstatSync(path).isSymbolicLink()) {
      throw new Error("Refusing symlink in Plaid local vault path")
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return
    throw error
  }
}

export class PlaidLocalVault {
  readonly file: string

  constructor(
    readonly dir: string,
    private readonly cipher: SecretCipher,
    private readonly platform: NodeJS.Platform = process.platform
  ) {
    this.file = join(dir, PLAID_LOCAL_VAULT_FILE)
  }

  available(): boolean {
    return canSealSecrets(this.cipher, this.platform)
  }

  storageBackend(): PlaidStorageBackend {
    return detectPlaidStorageBackend(this.cipher, this.platform)
  }

  exists(): boolean {
    try {
      const stat = lstatSync(this.file)
      return !stat.isSymbolicLink() && stat.isFile()
    } catch {
      return false
    }
  }

  private readPayload(): SealedPlaidVaultPayload | null {
    if (!this.available()) {
      throw new Error("OS keychain encryption is unavailable on this device")
    }
    assertNotSymlink(this.dir)
    assertNotSymlink(this.file)

    let raw: string
    try {
      raw = readFileSync(this.file, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
      throw error
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error("Plaid local vault envelope is malformed")
    }
    if (!isStoredEnvelope(parsed)) {
      throw new Error("Plaid local vault envelope failed validation")
    }

    const decrypted = this.cipher.decryptString(
      Buffer.from(parsed.sealed, "base64")
    )
    let payload: unknown
    try {
      payload = JSON.parse(decrypted)
    } catch {
      throw new Error("Plaid local vault payload is malformed")
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Plaid local vault payload failed validation")
    }
    const record = payload as Record<string, unknown>
    if (
      !isValidDekHex(record.dataEncryptionKeyHex) ||
      !Array.isArray(record.connections) ||
      !record.connections.every(isSealedConnection) ||
      (record.byoCredentials !== undefined &&
        !isByoCredentials(record.byoCredentials))
    ) {
      throw new Error("Plaid local vault payload failed schema validation")
    }

    return {
      dataEncryptionKeyHex: record.dataEncryptionKeyHex,
      connections: record.connections,
      ...(record.byoCredentials
        ? { byoCredentials: record.byoCredentials }
        : {}),
    }
  }

  private writePayload(payload: SealedPlaidVaultPayload): void {
    if (!this.available()) {
      throw new Error("OS keychain encryption is unavailable on this device")
    }
    assertNotSymlink(this.dir)
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    assertNotSymlink(this.dir)
    try {
      chmodSync(this.dir, 0o700)
    } catch {
      // Non-POSIX filesystems ignore chmod.
    }
    assertNotSymlink(this.file)

    const sealed = this.cipher
      .encryptString(JSON.stringify(payload))
      .toString("base64")
    const envelope: StoredPlaidVaultEnvelope = {
      v: 1,
      connectionCount: payload.connections.length,
      updatedAt: new Date().toISOString(),
      sealed,
    }

    const tmpFile = join(
      this.dir,
      `${PLAID_LOCAL_VAULT_FILE}.${randomUUID()}.tmp`
    )
    writeFileSync(tmpFile, JSON.stringify(envelope), {
      encoding: "utf8",
      mode: 0o600,
    })
    try {
      chmodSync(tmpFile, 0o600)
    } catch {
      // Non-POSIX filesystems ignore chmod.
    }
    try {
      renameSync(tmpFile, this.file)
    } catch (error) {
      try {
        rmSync(tmpFile, { force: true })
      } catch {
        // Ignore temp-file cleanup errors.
      }
      throw error
    }
  }

  /**
   * Returns the 32-byte AES-256-GCM DEK for encrypting the local SQLite store,
   * creating and sealing a new random DEK inside the OS keychain on first use.
   */
  getOrCreateDataEncryptionKey(): Buffer {
    const existing = this.readPayload()
    if (existing) {
      return Buffer.from(existing.dataEncryptionKeyHex, "hex")
    }
    const dek = randomBytes(32)
    this.writePayload({
      dataEncryptionKeyHex: dek.toString("hex"),
      connections: [],
    })
    return dek
  }

  /** Returns the DEK if a vault already exists, or null without creating one. */
  getDataEncryptionKey(): Buffer | null {
    const existing = this.readPayload()
    if (!existing) return null
    return Buffer.from(existing.dataEncryptionKeyHex, "hex")
  }

  /** Saves or updates a Plaid connection in the OS keychain vault. */
  saveConnection(
    input: Omit<PlaidSealedConnection, "connectionId" | "connectedAt"> & {
      readonly connectionId?: string
      readonly connectedAt?: string
    }
  ): PlaidSealedConnection {
    const existing = this.readPayload() ?? {
      dataEncryptionKeyHex: randomBytes(32).toString("hex"),
      connections: [],
    }
    const connection: PlaidSealedConnection = {
      connectionId:
        input.connectionId ??
        existing.connections.find(
          (item) =>
            item.itemId === input.itemId &&
            item.environment === input.environment
        )?.connectionId ??
        randomUUID(),
      itemId: input.itemId,
      accessToken: input.accessToken,
      environment: input.environment,
      institutionLabel: input.institutionLabel,
      connectedAt: input.connectedAt ?? new Date().toISOString(),
    }
    const remaining = existing.connections.filter(
      (item) =>
        item.connectionId !== connection.connectionId &&
        !(
          item.itemId === connection.itemId &&
          item.environment === connection.environment
        )
    )
    this.writePayload({
      ...existing,
      connections: [...remaining, connection],
    })
    return connection
  }

  listConnections(): readonly PlaidSealedConnection[] {
    return this.readPayload()?.connections ?? []
  }

  listPublicSummaries(): readonly PlaidPublicConnectionSummary[] {
    if (!this.exists()) return []
    const payload = this.readPayload()
    if (!payload) return []
    return payload.connections.map((item) => ({
      connectionId: item.connectionId,
      environment: item.environment,
      connectedAt: item.connectedAt,
      hasLabel: item.institutionLabel.trim().length > 0,
    }))
  }

  getConnection(connectionId?: string): PlaidSealedConnection | null {
    const connections = this.listConnections()
    if (connections.length === 0) return null
    if (!connectionId) return connections[0]
    return connections.find((c) => c.connectionId === connectionId) ?? null
  }

  removeConnection(connectionId: string): boolean {
    const existing = this.readPayload()
    if (!existing) return false
    const next = existing.connections.filter(
      (c) => c.connectionId !== connectionId
    )
    if (next.length === existing.connections.length) return false
    if (next.length === 0 && !existing.byoCredentials) {
      this.clear()
      return true
    }
    this.writePayload({
      ...existing,
      connections: next,
    })
    return true
  }

  saveByoCredentials(credentials: PlaidByoCredentials): void {
    const existing = this.readPayload() ?? {
      dataEncryptionKeyHex: randomBytes(32).toString("hex"),
      connections: [],
    }
    this.writePayload({
      ...existing,
      byoCredentials: {
        clientId: credentials.clientId.trim(),
        secret: credentials.secret.trim(),
      },
    })
  }

  getByoCredentials(): PlaidByoCredentials | null {
    return this.readPayload()?.byoCredentials ?? null
  }

  /** Unconditionally wipes the vault file and any orphaned temp files from disk. */
  clear(): void {
    try {
      rmSync(this.file, { force: true })
    } catch {
      // Ignore cleanup errors on already-removed vault files.
    }
    try {
      const prefix = `${PLAID_LOCAL_VAULT_FILE}.`
      for (const entry of readdirSync(this.dir)) {
        if (entry.startsWith(prefix) && entry.endsWith(".tmp")) {
          try {
            rmSync(join(this.dir, entry), { force: true })
          } catch {
            // Ignore per-file cleanup errors.
          }
        }
      }
    } catch {
      // Ignore missing directory.
    }
  }
}
