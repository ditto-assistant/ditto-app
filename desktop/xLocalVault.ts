/**
 * OS keychain-sealed session vault for Ditto Desktop's device-only X (`x.com`)
 * browser session.
 *
 * Security invariants:
 * - Uses Electron `safeStorage` + `canSealSecrets` (same boundary as
 *   `localWallet.ts` and `googleMessagesVault.ts`): fails closed when keychain
 *   encryption is unavailable or Linux falls back to `basic_text`.
 * - Never writes plaintext session cookies (`auth_token`, `ct0`, etc.) to disk.
 * - Refuses symlinks on both the directory and the vault file.
 * - Uses `0o700` directory + `0o600` atomic temp-file write + rename.
 * - Keeps session cookies strictly inside the Electron main process; never
 *   exposes raw cookies over IPC or to Ditto cloud.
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
export const X_LOCAL_VAULT_FILE = "x-session-vault.json"

export type XWriteApprovalMode = "always_ask" | "allow_autonomous"

export interface XLocalSessionPolicy {
  /**
   * Optional hardware/biometric user presence check (e.g. Touch ID on macOS)
   * before mutating X actions run. Defaults to `false` so autonomous/bot-run
   * X accounts can operate unattended when the user chooses.
   */
  readonly requireUserPresence: boolean
  /**
   * Controls whether X writes (posts, replies, quotes, reposts, DMs, media)
   * require a per-action approval card (`always_ask`, default) or may run
   * autonomously when explicitly opted in (`allow_autonomous`).
   */
  readonly writeApprovalMode: XWriteApprovalMode
}

export const DEFAULT_X_LOCAL_POLICY: XLocalSessionPolicy = {
  requireUserPresence: false,
  writeApprovalMode: "always_ask",
}

export interface XLocalAccountMetadata {
  readonly id: string
  readonly username: string
  readonly name: string
  readonly profileImageUrl?: string
}

export interface XLocalSessionRecord {
  /** Filtered `x.com` session cookies (must contain `auth_token` and `ct0`). */
  readonly cookies: Readonly<Record<string, string>>
  readonly connectedAt: string
  readonly account: XLocalAccountMetadata
  readonly policy: XLocalSessionPolicy
}

interface SealedSessionPayload {
  readonly accountId?: string
  readonly cookies: Readonly<Record<string, string>>
}

interface StoredXSessionEnvelope {
  readonly v: 2
  readonly account: XLocalAccountMetadata
  readonly connectedAt: string
  readonly policy: XLocalSessionPolicy
  readonly others?: readonly StoredXSessionEnvelope[]
  /** base64 of safeStorage.encryptString(JSON.stringify(SealedSessionPayload)). */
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

function parsePolicy(value: unknown): XLocalSessionPolicy {
  const failClosed: XLocalSessionPolicy = {
    requireUserPresence: true,
    writeApprovalMode: "always_ask",
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return failClosed
  }
  const r = value as Record<string, unknown>
  if (
    typeof r.requireUserPresence !== "boolean" ||
    (r.writeApprovalMode !== "always_ask" &&
      r.writeApprovalMode !== "allow_autonomous")
  ) {
    return failClosed
  }
  return {
    requireUserPresence: r.requireUserPresence,
    writeApprovalMode: r.writeApprovalMode,
  }
}

function isStoredXSessionEnvelope(
  value: unknown
): value is StoredXSessionEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    record.v === 2 &&
    isAccountMetadata(record.account) &&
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

  read(): XLocalSessionRecord | null {
    return this.snapshot().active
  }

  // A legacy v2 file is already a one-account vault. Keep the selected
  // envelope first and preserve all other sealed blobs on every atomic write.
  private envelopes(): {
    active?: StoredXSessionEnvelope
    entries: StoredXSessionEnvelope[]
    damaged?: unknown[]
  } {
    let raw: string
    try {
      const info = lstatSync(this.file)
      if (info.isSymbolicLink() || !info.isFile())
        throw new Error("Refusing symlink at X local vault path.")
      raw = readFileSync(this.file, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return { entries: [] }
      throw error
    }
    // Treat malformed contents as missing sessions so a fresh sign-in can
    // repair the vault. Filesystem failures above must still prevent writes.
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { entries: [] }
    }
    if (!parsed || typeof parsed !== "object") return { entries: [] }
    const { others, ...active } = parsed as StoredXSessionEnvelope
    // Preserve opaque damaged siblings across unrelated writes, but never
    // expose them as usable sessions or promote one to the default.
    const siblings = Array.isArray(others) ? others : []
    const entries = siblings.filter(isStoredXSessionEnvelope)
    const damaged = siblings.filter((item) => !isStoredXSessionEnvelope(item))
    if (isStoredXSessionEnvelope(active))
      return { active, entries: [active, ...entries], damaged }
    if ("sealed" in active) damaged.push(active)
    return { entries, damaged }
  }

  snapshot(): {
    active: XLocalSessionRecord | null
    records: XLocalSessionRecord[]
  } {
    const empty = { active: null, records: [] }
    if (!this.available()) return empty
    try {
      const { active: first, entries } = this.envelopes()
      const active = first ? this.unseal(first) : null
      const remaining = entries.flatMap((item) =>
        item === first ? [] : (this.unseal(item) ?? [])
      )
      return { active, records: active ? [active, ...remaining] : remaining }
    } catch {
      return empty
    }
  }

  readAll(): XLocalSessionRecord[] {
    return this.snapshot().records
  }

  private unseal(parsed: StoredXSessionEnvelope): XLocalSessionRecord | null {
    try {
      const decrypted = this.cipher.decryptString(
        Buffer.from(parsed.sealed, "base64")
      )
      const payload = JSON.parse(decrypted) as Partial<SealedSessionPayload>
      if (
        (payload.accountId !== undefined &&
          payload.accountId !== parsed.account.id) ||
        !payload.cookies ||
        typeof payload.cookies !== "object" ||
        Array.isArray(payload.cookies)
      ) {
        return null
      }
      const cookies: Record<string, string> = {}
      for (const [key, val] of Object.entries(payload.cookies)) {
        if (typeof val === "string" && val.length > 0) {
          cookies[key] = val
        }
      }
      if (!cookies.auth_token || !cookies.ct0) {
        return null
      }
      return {
        cookies,
        connectedAt: parsed.connectedAt,
        account: { ...parsed.account },
        policy: parsePolicy(parsed.policy),
      }
    } catch {
      return null
    }
  }

  save(record: XLocalSessionRecord): void {
    if (!this.available()) {
      throw new Error(
        "OS keychain encryption is unavailable. Cannot store X session securely."
      )
    }
    const authToken = (record.cookies.auth_token ?? "").trim()
    const ct0 = (record.cookies.ct0 ?? "").trim()
    if (!authToken || !ct0) {
      throw new Error(
        "Invalid X session record: missing required auth_token or ct0 cookie."
      )
    }
    if (!isAccountMetadata(record.account)) {
      throw new Error("Invalid X session record: invalid account metadata.")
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

    const sanitizedCookies: Record<string, string> = {}
    for (const [k, v] of Object.entries(record.cookies)) {
      const trimmed = v.trim()
      if (trimmed.length > 0) sanitizedCookies[k] = trimmed
    }

    const secretPayload: SealedSessionPayload = {
      accountId: record.account.id.trim(),
      cookies: sanitizedCookies,
    }
    const sealed = this.cipher
      .encryptString(JSON.stringify(secretPayload))
      .toString("base64")

    const envelope: StoredXSessionEnvelope = {
      v: 2,
      account: {
        id: record.account.id.trim(),
        username: record.account.username.trim(),
        name: record.account.name.trim(),
        ...(record.account.profileImageUrl
          ? { profileImageUrl: record.account.profileImageUrl }
          : {}),
      },
      connectedAt: record.connectedAt,
      policy: parsePolicy(record.policy),
      sealed,
    }

    const { entries, damaged } = this.envelopes()
    const others = entries.filter(
      (item) => item.account.id !== envelope.account.id
    )
    this.write([envelope, ...others], damaged)
  }

  select(id: string): boolean {
    const { entries, damaged } = this.envelopes()
    const selected = entries.find((entry) => entry.account.id === id)
    if (!selected || !this.unseal(selected)) return false
    this.write(
      [selected, ...entries.filter((entry) => entry.account.id !== id)],
      damaged
    )
    return true
  }

  remove(id: string): void {
    const { entries, damaged } = this.envelopes()
    const remaining = entries.filter((entry) => entry.account.id !== id)
    if (remaining.length || damaged?.length) this.write(remaining, damaged)
    else this.clear()
  }

  private write(
    [active, ...siblings]: StoredXSessionEnvelope[],
    damaged: unknown[] = []
  ): void {
    const others = [...siblings, ...damaged]
    if ((!active && !others.length) || lstatSync(this.dir).isSymbolicLink())
      throw new Error("Invalid X vault")
    const envelope = others.length ? { ...active, others } : active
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
