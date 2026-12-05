/**
 * OS keychain-sealed token vault for Ditto Desktop's device-only X OAuth 2.0
 * connection.
 *
 * Security invariants:
 * - Uses Electron `safeStorage` + `canSealSecrets` (same boundary as
 *   `localWallet.ts` and `googleMessagesVault.ts`): fails closed when keychain
 *   encryption is unavailable or Linux uses `basic_text`.
 * - Never writes plaintext access tokens or refresh tokens to disk.
 * - Refuses symlinks on both the directory and the vault file.
 * - Uses `0o700` directory + `0o600` atomic temp-file write + rename.
 * - Keeps tokens strictly inside the Electron main process; never exposes raw
 *   tokens over IPC or to Ditto cloud.
 */
import { randomUUID } from "node:crypto"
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
import { canSealSecrets, type SecretCipher } from "./localWallet"

export const X_LOCAL_VAULT_DIR = "x-local-auth"
export const X_LOCAL_VAULT_FILE = "x-oauth-vault.json"

export interface XLocalAccountMetadata {
  readonly id: string
  readonly username: string
  readonly name: string
  readonly profileImageUrl?: string
}

export interface XLocalTokenRecord {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly tokenType: string
  readonly scopes: readonly string[]
  readonly expiresAtMs: number | null
  readonly connectedAt: string
  readonly account: XLocalAccountMetadata
}

interface SealedTokenPayload {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly tokenType: string
}

interface StoredXVaultEnvelope {
  readonly v: 1
  readonly account: XLocalAccountMetadata
  readonly scopes: readonly string[]
  readonly expiresAtMs: number | null
  readonly connectedAt: string
  /** base64 of safeStorage.encryptString(JSON.stringify(SealedTokenPayload)). */
  readonly sealed: string
}

function isAccountMetadata(value: unknown): value is XLocalAccountMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.id === "string" &&
    record.id.length > 0 &&
    record.id.length <= 128 &&
    typeof record.username === "string" &&
    record.username.length > 0 &&
    record.username.length <= 128 &&
    typeof record.name === "string" &&
    record.name.length <= 256 &&
    (record.profileImageUrl === undefined ||
      typeof record.profileImageUrl === "string")
  )
}

function isStoredXVaultEnvelope(value: unknown): value is StoredXVaultEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    record.v === 1 &&
    isAccountMetadata(record.account) &&
    Array.isArray(record.scopes) &&
    record.scopes.every((s) => typeof s === "string" && s.length > 0) &&
    (record.expiresAtMs === null ||
      (typeof record.expiresAtMs === "number" &&
        Number.isFinite(record.expiresAtMs))) &&
    typeof record.connectedAt === "string" &&
    record.connectedAt.length > 0 &&
    typeof record.sealed === "string" &&
    record.sealed.length > 0
  )
}

export type XStorageBackendLabel =
  | "macos_keychain"
  | "windows_dpapi"
  | "linux_secret_service"
  | "unavailable"

export function describeDesktopKeychainBackend(
  cipher: SecretCipher,
  platform: NodeJS.Platform = process.platform
): XStorageBackendLabel {
  if (!canSealSecrets(cipher, platform)) return "unavailable"
  if (platform === "darwin") return "macos_keychain"
  if (platform === "win32") return "windows_dpapi"
  return "linux_secret_service"
}

export class XLocalVault {
  readonly file: string

  constructor(
    readonly dir: string,
    private readonly cipher: SecretCipher,
    private readonly platform: NodeJS.Platform = process.platform
  ) {
    this.file = join(dir, X_LOCAL_VAULT_FILE)
  }

  available(): boolean {
    return canSealSecrets(this.cipher, this.platform)
  }

  storageBackend(): XStorageBackendLabel {
    return describeDesktopKeychainBackend(this.cipher, this.platform)
  }

  read(): XLocalTokenRecord | null {
    let raw: string
    try {
      const info = lstatSync(this.file)
      if (info.isSymbolicLink() || !info.isFile()) return null
      raw = readFileSync(this.file, "utf8")
    } catch {
      return null
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return null
    }
    if (!isStoredXVaultEnvelope(parsed)) return null
    if (!this.available()) return null

    try {
      const decrypted = this.cipher.decryptString(
        Buffer.from(parsed.sealed, "base64")
      )
      const payload = JSON.parse(decrypted) as Partial<SealedTokenPayload>
      if (
        typeof payload.accessToken !== "string" ||
        payload.accessToken.length === 0
      ) {
        return null
      }
      const refreshToken =
        typeof payload.refreshToken === "string" &&
        payload.refreshToken.length > 0
          ? payload.refreshToken
          : undefined
      const tokenType =
        typeof payload.tokenType === "string" && payload.tokenType.length > 0
          ? payload.tokenType
          : "bearer"
      return {
        accessToken: payload.accessToken,
        refreshToken,
        tokenType,
        scopes: [...parsed.scopes],
        expiresAtMs: parsed.expiresAtMs,
        connectedAt: parsed.connectedAt,
        account: { ...parsed.account },
      }
    } catch {
      return null
    }
  }

  save(record: XLocalTokenRecord): void {
    if (!this.available()) {
      throw new Error(
        "OS keychain encryption is unavailable. Cannot store X OAuth tokens securely."
      )
    }
    const accessToken = record.accessToken.trim()
    const refreshToken = record.refreshToken?.trim() || undefined
    if (!accessToken) {
      throw new Error("Invalid X OAuth token record: missing access token.")
    }
    if (!isAccountMetadata(record.account)) {
      throw new Error("Invalid X OAuth token record: invalid account metadata.")
    }

    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const dirInfo = lstatSync(this.dir)
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      throw new Error("X local vault directory is invalid.")
    }
    try {
      const existing = lstatSync(this.file)
      if (existing.isSymbolicLink() || !existing.isFile()) {
        throw new Error("Refusing symlink at X local vault path.")
      }
    } catch (error) {
      if (
        !(
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "ENOENT"
        )
      ) {
        throw error
      }
    }
    try {
      chmodSync(this.dir, 0o700)
    } catch {
      // POSIX mode bits are not enforced on Windows.
    }

    const secretPayload: SealedTokenPayload = {
      accessToken,
      ...(refreshToken ? { refreshToken } : {}),
      tokenType: record.tokenType || "bearer",
    }
    const sealed = this.cipher
      .encryptString(JSON.stringify(secretPayload))
      .toString("base64")

    const envelope: StoredXVaultEnvelope = {
      v: 1,
      account: {
        id: record.account.id.trim(),
        username: record.account.username.trim(),
        name: record.account.name.trim(),
        ...(record.account.profileImageUrl
          ? { profileImageUrl: record.account.profileImageUrl }
          : {}),
      },
      scopes: [...record.scopes],
      expiresAtMs: record.expiresAtMs,
      connectedAt: record.connectedAt,
      sealed,
    }

    const tempFile = `${this.file}.${randomUUID()}.tmp`
    try {
      writeFileSync(tempFile, JSON.stringify(envelope), {
        mode: 0o600,
        flag: "wx",
      })
      renameSync(tempFile, this.file)
      try {
        chmodSync(this.file, 0o600)
      } catch {
        // POSIX mode bits are not enforced on Windows.
      }
    } finally {
      rmSync(tempFile, { force: true })
    }
  }

  clear(): void {
    rmSync(this.file, { force: true })
  }
}
