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

export interface GoogleMessagesSessionRecord {
  readonly accountId: string
  readonly displayName: string
  readonly session: string
}

interface StoredVaultEnvelope {
  readonly v: 1
  readonly accountId: string
  readonly displayName: string
  /** base64 of safeStorage.encryptString(JSON.stringify({ accountId, session })). */
  readonly sealed: string
}

function isStoredVaultEnvelope(value: unknown): value is StoredVaultEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    record.v === 1 &&
    typeof record.accountId === "string" &&
    record.accountId.length > 0 &&
    record.accountId.length <= 256 &&
    typeof record.displayName === "string" &&
    typeof record.sealed === "string" &&
    record.sealed.length > 0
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

  read(): GoogleMessagesSessionRecord | null {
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
    if (!isStoredVaultEnvelope(parsed)) return null
    if (!this.available()) return null

    try {
      const decrypted = this.cipher.decryptString(
        Buffer.from(parsed.sealed, "base64")
      )
      const payload = JSON.parse(decrypted) as {
        accountId?: unknown
        session?: unknown
      }
      if (
        payload?.accountId !== parsed.accountId ||
        typeof payload.session !== "string" ||
        payload.session.length === 0
      ) {
        return null
      }
      return {
        accountId: parsed.accountId,
        displayName: parsed.displayName || "Android phone",
        session: payload.session,
      }
    } catch {
      return null
    }
  }

  save(record: GoogleMessagesSessionRecord): void {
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

    const sealed = this.cipher
      .encryptString(JSON.stringify({ accountId, session }))
      .toString("base64")
    const envelope: StoredVaultEnvelope = {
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

  clear(): void {
    rmSync(this.file, { force: true })
  }
}
