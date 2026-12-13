/**
 * OS keychain-sealed key vault for Ditto Desktop's coding-agent trace backup
 * and encrypted local index (DITTO-3929).
 *
 * Security invariants:
 * - Uses Electron `safeStorage` + `canSealSecrets` (fail-closed when OS
 *   keychain encryption is unavailable or Linux uses `basic_text`).
 * - Seals the 32-byte client-only Backup Root Key (BRK) and the 32-byte local
 *   SQLite index DEK inside OS keychain ciphertext.
 * - Never writes raw key bytes to disk, never exposes raw keys over IPC, and
 *   never transmits keys to Ditto Cloud.
 * - Refuses symlinks on vault directory and vault file (`0o700` dir, `0o600` file).
 */
import { randomBytes, randomUUID } from "node:crypto"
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
import { canSealSecrets, type SecretCipher } from "../localWallet"
import { deriveBackupRootKeyFromLFRK, generateBackupRootKey } from "./dcb1"

export const AGENT_TRACE_LOCAL_DIR = "agent-traces"
export const AGENT_TRACE_VAULT_FILE = "agent-trace-vault.json"

interface SealedAgentTraceVaultPayload {
  readonly backupRootKeyHex: string
  readonly localIndexDekHex: string
  readonly deviceId: string
  readonly createdAt: string
}

interface StoredAgentTraceVaultEnvelope {
  readonly v: 1
  readonly deviceId: string
  readonly updatedAt: string
  /** base64 of safeStorage.encryptString(JSON.stringify(SealedAgentTraceVaultPayload)). */
  readonly sealed: string
}

export interface AgentTraceVaultKeys {
  readonly backupRootKey: Buffer
  readonly localIndexDek: Buffer
  readonly deviceId: string
}

const HEX_64_RE = /^[0-9a-f]{64}$/i

function assertNotSymlink(targetPath: string): void {
  try {
    if (lstatSync(targetPath).isSymbolicLink()) {
      throw new Error("Refusing symlink in agent trace vault path")
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return
    throw error
  }
}

export class AgentTraceVault {
  readonly dirPath: string
  readonly filePath: string

  constructor(
    baseDir: string,
    private readonly cipher: SecretCipher
  ) {
    this.dirPath = join(baseDir, AGENT_TRACE_LOCAL_DIR)
    this.filePath = join(this.dirPath, AGENT_TRACE_VAULT_FILE)
  }

  isAvailable(): boolean {
    return canSealSecrets(this.cipher)
  }

  hasVault(): boolean {
    try {
      const stat = lstatSync(this.filePath)
      return !stat.isSymbolicLink() && stat.isFile()
    } catch {
      return false
    }
  }

  ensureKeys(options?: {
    readonly lfrk?: Uint8Array
    readonly userId?: string
  }): AgentTraceVaultKeys {
    if (!this.isAvailable()) {
      throw new Error("OS keychain encryption is unavailable on this computer")
    }
    const existing = this.readSealedPayload()
    if (existing) {
      return {
        backupRootKey: Buffer.from(existing.backupRootKeyHex, "hex"),
        localIndexDek: Buffer.from(existing.localIndexDekHex, "hex"),
        deviceId: existing.deviceId,
      }
    }

    const brk =
      options?.lfrk && options?.userId
        ? deriveBackupRootKeyFromLFRK(options.lfrk, options.userId)
        : generateBackupRootKey()
    const dek = randomBytes(32)
    const deviceId = `dev_${randomBytes(8).toString("hex")}`
    const payload: SealedAgentTraceVaultPayload = {
      backupRootKeyHex: brk.toString("hex"),
      localIndexDekHex: dek.toString("hex"),
      deviceId,
      createdAt: new Date().toISOString(),
    }
    this.writeSealedPayload(payload)
    return {
      backupRootKey: brk,
      localIndexDek: dek,
      deviceId,
    }
  }

  /**
   * Imports an existing 256-bit Backup Root Key (e.g. from a user's Recovery
   * Kit on a new computer) so previously backed-up cloud snapshots can be
   * decrypted and restored locally. Refuses to silently overwrite a different
   * existing key unless `overwrite: true` is explicitly passed.
   */
  importBackupRootKeyHex(
    backupRootKeyHex: string,
    options?: { readonly overwrite?: boolean }
  ): AgentTraceVaultKeys {
    if (!this.isAvailable()) {
      throw new Error("OS keychain encryption is unavailable on this computer")
    }
    const trimmed = backupRootKeyHex.trim().toLowerCase()
    if (!HEX_64_RE.test(trimmed)) {
      throw new Error("Backup root key must be 64 hexadecimal characters")
    }
    const existing = this.readSealedPayload()
    if (
      existing &&
      existing.backupRootKeyHex !== trimmed &&
      options?.overwrite !== true
    ) {
      throw new Error(
        "Vault already holds a different backup root key; wipe or pass overwrite: true"
      )
    }
    const payload: SealedAgentTraceVaultPayload = {
      backupRootKeyHex: trimmed,
      localIndexDekHex:
        existing?.localIndexDekHex ?? randomBytes(32).toString("hex"),
      deviceId: existing?.deviceId ?? `dev_${randomBytes(8).toString("hex")}`,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    }
    this.writeSealedPayload(payload)
    return {
      backupRootKey: Buffer.from(payload.backupRootKeyHex, "hex"),
      localIndexDek: Buffer.from(payload.localIndexDekHex, "hex"),
      deviceId: payload.deviceId,
    }
  }

  destroyAll(): void {
    try {
      rmSync(this.filePath, { force: true })
    } catch {
      // Ignore missing vault file.
    }
  }

  private readSealedPayload(): SealedAgentTraceVaultPayload | null {
    assertNotSymlink(this.dirPath)
    assertNotSymlink(this.filePath)
    let raw: string
    try {
      raw = readFileSync(this.filePath, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null
      throw error
    }
    const envelope = JSON.parse(raw) as Partial<StoredAgentTraceVaultEnvelope>
    if (envelope.v !== 1 || typeof envelope.sealed !== "string") {
      throw new Error("Corrupted agent trace vault envelope")
    }
    const decrypted = this.cipher.decryptString(
      Buffer.from(envelope.sealed, "base64")
    )
    const parsed = JSON.parse(
      decrypted
    ) as Partial<SealedAgentTraceVaultPayload>
    if (
      typeof parsed.backupRootKeyHex !== "string" ||
      !HEX_64_RE.test(parsed.backupRootKeyHex) ||
      typeof parsed.localIndexDekHex !== "string" ||
      !HEX_64_RE.test(parsed.localIndexDekHex) ||
      typeof parsed.deviceId !== "string" ||
      parsed.deviceId.length === 0
    ) {
      throw new Error("Corrupted agent trace vault payload")
    }
    return {
      backupRootKeyHex: parsed.backupRootKeyHex,
      localIndexDekHex: parsed.localIndexDekHex,
      deviceId: parsed.deviceId,
      createdAt:
        typeof parsed.createdAt === "string"
          ? parsed.createdAt
          : new Date().toISOString(),
    }
  }

  private writeSealedPayload(payload: SealedAgentTraceVaultPayload): void {
    assertNotSymlink(this.dirPath)
    mkdirSync(this.dirPath, { recursive: true, mode: 0o700 })
    try {
      chmodSync(this.dirPath, 0o700)
    } catch {
      // Windows ignores POSIX chmod.
    }
    assertNotSymlink(this.filePath)
    const sealed = this.cipher
      .encryptString(JSON.stringify(payload))
      .toString("base64")
    const envelope: StoredAgentTraceVaultEnvelope = {
      v: 1,
      deviceId: payload.deviceId,
      updatedAt: new Date().toISOString(),
      sealed,
    }
    const tmpPath = `${this.filePath}.${randomUUID()}.tmp`
    try {
      writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), {
        mode: 0o600,
      })
      try {
        chmodSync(tmpPath, 0o600)
      } catch {
        // Ignore on non-POSIX.
      }
      renameSync(tmpPath, this.filePath)
    } catch (error) {
      try {
        rmSync(tmpPath, { force: true })
      } catch {
        // Best-effort cleanup of temp file.
      }
      throw error
    }
  }
}
