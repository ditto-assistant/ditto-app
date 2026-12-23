/**
 * Encrypted local session store for Ditto Desktop's Google Messages sidecar.
 *
 * Uses the same OS keychain boundary (`safeStorage` + `canSealSecrets`) as
 * `localWallet.ts` and `accountVault.ts`:
 * - Fails closed when OS keychain encryption is unavailable (no plaintext
 *   fallback on disk, including Linux `basic_text` backends).
 * - Refuses symlinks on both the directory and the vault file.
 * - Uses `0o700` directory + `0o600` atomic temp-file write + rename.
 * - Keeps the opaque bridge session strictly in main-process memory / vault;
 *   never forwards it across IPC to the renderer.
 * - Supports non-destructive inspection and idempotent v1 -> v2 migration
 *   without ever deleting credentials on read or migration failure.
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

export const GOOGLE_MESSAGES_VAULT_FILE = "googlemessages-vault.json"

const OWNER_HASH_RE = /^[a-f0-9]{32}$/

export interface GoogleMessagesSessionRecord {
  readonly accountId: string
  readonly displayName: string
  readonly session: string
}

export interface GoogleMessagesVaultSaveMeta {
  readonly ownerAccountHash?: string | null
  readonly appVersion?: string | null
  readonly migratedAt?: string | null
}

interface StoredVaultEnvelopeV1 {
  readonly v: 1
  readonly accountId: string
  readonly displayName: string
  /** base64 of safeStorage.encryptString(JSON.stringify({ accountId, session })). */
  readonly sealed: string
}

interface StoredVaultEnvelopeV2 {
  readonly v: 2
  readonly accountId: string
  readonly displayName: string
  /** One-way SHA-256 hash of the owning Ditto account UID (never raw UID). */
  readonly ownerAccountHash?: string
  /** App version that wrote or migrated this vault entry. */
  readonly appVersion?: string
  readonly migratedAt?: string
  /** base64 of safeStorage.encryptString(JSON.stringify({ accountId, session, ownerAccountHash? })). */
  readonly sealed: string
}

type StoredVaultEnvelope = StoredVaultEnvelopeV1 | StoredVaultEnvelopeV2

export type GoogleMessagesVaultInvalidReason =
  | "keychain_unavailable"
  | "decryption_failed"
  | "corrupt_envelope"
  | "owner_mismatch"
  | "unsafe_path"
  | "io_error"

export type GoogleMessagesVaultInspection =
  | { readonly state: "absent" }
  | {
      readonly state: "valid"
      readonly record: GoogleMessagesSessionRecord
      readonly version: 1 | 2
      readonly ownerAccountHash: string | null
      readonly appVersion: string | null
    }
  | {
      readonly state: "invalid"
      readonly reason: GoogleMessagesVaultInvalidReason
      readonly accountId?: string
      readonly displayName?: string
    }

export type GoogleMessagesVaultMigrationResult =
  | {
      readonly status: "absent"
      readonly preservedExisting: true
    }
  | {
      readonly status: "already_current"
      readonly version: 2
      readonly preservedExisting: true
    }
  | {
      readonly status: "migrated"
      readonly fromVersion: 1 | 2
      readonly toVersion: 2
      readonly preservedExisting: true
    }
  | {
      readonly status: "migrated_from_legacy"
      readonly fromVersion: 1 | 2
      readonly toVersion: 2
      readonly preservedExisting: true
    }
  | {
      readonly status: "failed"
      readonly reason: GoogleMessagesVaultInvalidReason | "write_failed"
      readonly preservedExisting: true
    }

function isStoredVaultEnvelope(value: unknown): value is StoredVaultEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.v !== 1 && record.v !== 2) return false
  if (
    typeof record.accountId !== "string" ||
    record.accountId.length === 0 ||
    record.accountId.length > 256 ||
    typeof record.displayName !== "string" ||
    typeof record.sealed !== "string" ||
    record.sealed.length === 0
  ) {
    return false
  }
  if (record.v === 2) {
    if (
      record.ownerAccountHash !== undefined &&
      (typeof record.ownerAccountHash !== "string" ||
        !OWNER_HASH_RE.test(record.ownerAccountHash))
    ) {
      return false
    }
    if (
      record.appVersion !== undefined &&
      (typeof record.appVersion !== "string" || record.appVersion.length > 64)
    ) {
      return false
    }
    if (
      record.migratedAt !== undefined &&
      (typeof record.migratedAt !== "string" || record.migratedAt.length > 64)
    ) {
      return false
    }
  }
  return true
}

function isEnoent(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  )
}

export class GoogleMessagesVault {
  readonly file: string

  constructor(
    readonly dir: string,
    private readonly cipher: SecretCipher,
    private readonly platform: NodeJS.Platform = process.platform
  ) {
    this.file = join(dir, GOOGLE_MESSAGES_VAULT_FILE)
  }

  available(): boolean {
    return canSealSecrets(this.cipher, this.platform)
  }

  /**
   * Non-destructively inspects a vault file and distinguishes between absent,
   * valid, and invalid/unreadable states without ever deleting or mutating it.
   */
  inspect(options?: {
    expectedOwnerAccountHash?: string | null
  }): GoogleMessagesVaultInspection {
    return this.inspectFile(this.file, options)
  }

  private inspectFile(
    targetFile: string,
    options?: { expectedOwnerAccountHash?: string | null }
  ): GoogleMessagesVaultInspection {
    let raw: string
    try {
      const info = lstatSync(targetFile)
      if (info.isSymbolicLink() || !info.isFile()) {
        return { state: "invalid", reason: "unsafe_path" }
      }
      raw = readFileSync(targetFile, "utf8")
    } catch (error) {
      if (isEnoent(error)) return { state: "absent" }
      return { state: "invalid", reason: "io_error" }
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { state: "invalid", reason: "corrupt_envelope" }
    }
    if (!isStoredVaultEnvelope(parsed)) {
      return { state: "invalid", reason: "corrupt_envelope" }
    }

    const displayName = parsed.displayName || "Android phone"
    const rawExpectedOwner = options?.expectedOwnerAccountHash
    if (rawExpectedOwner !== undefined && rawExpectedOwner !== null) {
      if (
        typeof rawExpectedOwner !== "string" ||
        !OWNER_HASH_RE.test(rawExpectedOwner)
      ) {
        return {
          state: "invalid",
          reason: "owner_mismatch",
          accountId: parsed.accountId,
          displayName,
        }
      }
    }
    const expectedOwner =
      typeof rawExpectedOwner === "string" ? rawExpectedOwner : null

    if (
      parsed.v === 2 &&
      expectedOwner &&
      parsed.ownerAccountHash &&
      parsed.ownerAccountHash !== expectedOwner
    ) {
      return {
        state: "invalid",
        reason: "owner_mismatch",
        accountId: parsed.accountId,
        displayName,
      }
    }

    if (!this.available()) {
      return {
        state: "invalid",
        reason: "keychain_unavailable",
        accountId: parsed.accountId,
        displayName,
      }
    }

    try {
      const decrypted = this.cipher.decryptString(
        Buffer.from(parsed.sealed, "base64")
      )
      const payload = JSON.parse(decrypted) as {
        accountId?: unknown
        session?: unknown
        ownerAccountHash?: unknown
      }
      if (
        payload?.accountId !== parsed.accountId ||
        typeof payload.session !== "string" ||
        payload.session.length === 0
      ) {
        return {
          state: "invalid",
          reason: "corrupt_envelope",
          accountId: parsed.accountId,
          displayName,
        }
      }
      if (
        parsed.v === 2 &&
        parsed.ownerAccountHash &&
        payload.ownerAccountHash !== parsed.ownerAccountHash
      ) {
        return {
          state: "invalid",
          reason: "corrupt_envelope",
          accountId: parsed.accountId,
          displayName,
        }
      }
      const ownerAccountHash =
        parsed.v === 2 && typeof parsed.ownerAccountHash === "string"
          ? parsed.ownerAccountHash
          : null
      return {
        state: "valid",
        record: {
          accountId: parsed.accountId,
          displayName,
          session: payload.session,
        },
        version: parsed.v,
        ownerAccountHash,
        appVersion:
          parsed.v === 2 && typeof parsed.appVersion === "string"
            ? parsed.appVersion
            : null,
      }
    } catch {
      return {
        state: "invalid",
        reason: "decryption_failed",
        accountId: parsed.accountId,
        displayName,
      }
    }
  }

  read(options?: {
    expectedOwnerAccountHash?: string | null
  }): GoogleMessagesSessionRecord | null {
    const inspected = this.inspect(options)
    return inspected.state === "valid" ? inspected.record : null
  }

  save(
    record: GoogleMessagesSessionRecord,
    meta?: GoogleMessagesVaultSaveMeta
  ): void {
    if (!this.available()) {
      throw new Error(
        "This computer's keychain encryption is unavailable. Cannot store Google Messages session securely."
      )
    }
    const accountId = record.accountId.trim()
    const displayName = record.displayName.trim() || "Android phone"
    const session = record.session.trim()
    if (!accountId || !session) {
      throw new Error("Invalid Google Messages session record.")
    }

    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const dirInfo = lstatSync(this.dir)
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      throw new Error("Google Messages vault directory is invalid.")
    }
    try {
      const existing = lstatSync(this.file)
      if (existing.isSymbolicLink() || !existing.isFile()) {
        throw new Error("Refusing symlink at Google Messages vault path.")
      }
    } catch (error) {
      if (!isEnoent(error)) {
        throw error
      }
    }
    try {
      chmodSync(this.dir, 0o700)
    } catch {
      // POSIX mode bits are not enforced on Windows.
    }

    const ownerAccountHash =
      typeof meta?.ownerAccountHash === "string" &&
      OWNER_HASH_RE.test(meta.ownerAccountHash)
        ? meta.ownerAccountHash
        : undefined
    const appVersion =
      typeof meta?.appVersion === "string" && meta.appVersion.trim().length > 0
        ? meta.appVersion.trim().slice(0, 64)
        : undefined
    const migratedAt =
      typeof meta?.migratedAt === "string" && meta.migratedAt.trim().length > 0
        ? meta.migratedAt.trim().slice(0, 64)
        : undefined

    const writeV2 = Boolean(ownerAccountHash || appVersion || migratedAt)
    const sealedPayload = writeV2
      ? {
          accountId,
          session,
          ...(ownerAccountHash ? { ownerAccountHash } : {}),
        }
      : { accountId, session }
    const sealed = this.cipher
      .encryptString(JSON.stringify(sealedPayload))
      .toString("base64")
    const envelope: StoredVaultEnvelope = writeV2
      ? {
          v: 2,
          accountId,
          displayName,
          ...(ownerAccountHash ? { ownerAccountHash } : {}),
          ...(appVersion ? { appVersion } : {}),
          ...(migratedAt ? { migratedAt } : {}),
          sealed,
        }
      : {
          v: 1,
          accountId,
          displayName,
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

  /**
   * Idempotently upgrades a v1 vault (or a valid legacy vault path) to the v2
   * owner-stamped envelope. Never deletes or truncates existing credentials on
   * any failure (keychain unavailable, decryption failure, corrupt JSON, or
   * filesystem write error).
   */
  migrate(options?: {
    ownerAccountHash?: string | null
    appVersion?: string | null
    legacyFiles?: readonly string[]
    now?: () => Date
  }): GoogleMessagesVaultMigrationResult {
    const requestedOwner =
      typeof options?.ownerAccountHash === "string" &&
      OWNER_HASH_RE.test(options.ownerAccountHash)
        ? options.ownerAccountHash
        : null
    const appVersion =
      typeof options?.appVersion === "string" &&
      options.appVersion.trim().length > 0
        ? options.appVersion.trim().slice(0, 64)
        : undefined
    const migratedAt = (options?.now?.() ?? new Date()).toISOString()

    const current = this.inspect({
      expectedOwnerAccountHash: requestedOwner,
    })
    if (current.state === "valid") {
      if (
        current.ownerAccountHash &&
        requestedOwner &&
        current.ownerAccountHash !== requestedOwner
      ) {
        return {
          status: "failed",
          reason: "owner_mismatch",
          preservedExisting: true,
        }
      }
      const ownerMatches =
        !requestedOwner || current.ownerAccountHash === requestedOwner
      if (current.version === 2 && ownerMatches) {
        return {
          status: "already_current",
          version: 2,
          preservedExisting: true,
        }
      }
      try {
        this.save(current.record, {
          ownerAccountHash: requestedOwner ?? current.ownerAccountHash,
          appVersion: appVersion ?? current.appVersion,
          migratedAt,
        })
        return {
          status: "migrated",
          fromVersion: current.version,
          toVersion: 2,
          preservedExisting: true,
        }
      } catch {
        // Atomic temp-file write failed; the existing canonical vault file is untouched.
        return {
          status: "failed",
          reason: "write_failed",
          preservedExisting: true,
        }
      }
    }

    if (current.state === "invalid") {
      // Preserve the unreadable vault on disk so credentials are never lost on failure.
      return {
        status: "failed",
        reason: current.reason,
        preservedExisting: true,
      }
    }

    // Canonical file is absent; check optional legacy file candidates without deleting them on failure.
    let firstLegacyFailure: GoogleMessagesVaultInvalidReason | null = null
    for (const candidate of options?.legacyFiles ?? []) {
      if (!candidate || candidate === this.file) continue
      const legacy = this.inspectFile(candidate, {
        expectedOwnerAccountHash: requestedOwner,
      })
      if (legacy.state === "valid") {
        try {
          this.save(legacy.record, {
            ownerAccountHash: requestedOwner ?? legacy.ownerAccountHash,
            appVersion: appVersion ?? legacy.appVersion,
            migratedAt,
          })
          return {
            status: "migrated_from_legacy",
            fromVersion: legacy.version,
            toVersion: 2,
            preservedExisting: true,
          }
        } catch {
          return {
            status: "failed",
            reason: "write_failed",
            preservedExisting: true,
          }
        }
      }
      if (legacy.state === "invalid" && !firstLegacyFailure) {
        firstLegacyFailure = legacy.reason
      }
    }

    if (firstLegacyFailure) {
      return {
        status: "failed",
        reason: firstLegacyFailure,
        preservedExisting: true,
      }
    }
    return { status: "absent", preservedExisting: true }
  }

  clear(): void {
    rmSync(this.file, { force: true })
  }
}
