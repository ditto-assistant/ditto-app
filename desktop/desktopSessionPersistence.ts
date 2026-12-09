/**
 * Persists the desktop session-preservation rollout state and the hashed owner
 * of the active Ditto account across Ditto Desktop restarts and updates.
 *
 * Security & privacy invariants:
 * - Never stores raw user IDs, tokens, cookies, or encryption keys on disk.
 *   Only a one-way SHA-256 account hash (matching AccountVault's scope hash)
 *   and the last seen app version are written.
 * - Fails closed when the state file is missing or unreadable (`enabled: false`),
 *   so behavior is unchanged while `desktop_preserve_sessions_on_update` is off.
 * - Refuses symlinks on both the directory and state file, using `0o700` dir
 *   and `0o600` atomic temp-file write + rename.
 */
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
import { isAccountId } from "./identity/accountVault"

export const DESKTOP_SESSION_PERSISTENCE_FILE =
  "desktop-session-persistence.json"

const ACCOUNT_HASH_RE = /^[a-f0-9]{32}$/

export interface DesktopSessionPersistenceState {
  readonly v: 1
  readonly enabled: boolean
  readonly lastActiveAccountHash: string | null
  readonly lastAppVersion: string | null
  readonly updatedAt: string | null
}

const DEFAULT_STATE: DesktopSessionPersistenceState = {
  v: 1,
  enabled: false,
  lastActiveAccountHash: null,
  lastAppVersion: null,
  updatedAt: null,
}

export function hashDesktopAccountUid(uid: string): string {
  if (!isAccountId(uid)) {
    throw new Error("Invalid Ditto account.")
  }
  return createHash("sha256")
    .update(`ditto-desktop-account:${uid}`)
    .digest("hex")
    .slice(0, 32)
}

function isValidState(value: unknown): value is DesktopSessionPersistenceState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record.v !== 1 || typeof record.enabled !== "boolean") return false
  if (
    record.lastActiveAccountHash !== null &&
    (typeof record.lastActiveAccountHash !== "string" ||
      !ACCOUNT_HASH_RE.test(record.lastActiveAccountHash))
  ) {
    return false
  }
  if (
    record.lastAppVersion !== null &&
    (typeof record.lastAppVersion !== "string" ||
      record.lastAppVersion.length > 64)
  ) {
    return false
  }
  if (
    record.updatedAt !== null &&
    (typeof record.updatedAt !== "string" || record.updatedAt.length > 64)
  ) {
    return false
  }
  return true
}

export class DesktopSessionPersistence {
  readonly file: string

  constructor(
    readonly dir: string,
    private readonly now: () => Date = () => new Date()
  ) {
    this.file = join(dir, DESKTOP_SESSION_PERSISTENCE_FILE)
  }

  readState(): DesktopSessionPersistenceState {
    try {
      const info = lstatSync(this.file)
      if (info.isSymbolicLink() || !info.isFile()) return DEFAULT_STATE
      const parsed: unknown = JSON.parse(readFileSync(this.file, "utf8"))
      return isValidState(parsed) ? parsed : DEFAULT_STATE
    } catch {
      return DEFAULT_STATE
    }
  }

  isEnabled(): boolean {
    return this.readState().enabled
  }

  lastActiveAccountHash(): string | null {
    return this.readState().lastActiveAccountHash
  }

  lastAppVersion(): string | null {
    return this.readState().lastAppVersion
  }

  /**
   * Returns true only when:
   * 1. The `desktop_preserve_sessions_on_update` feature flag is persisted as enabled, and
   * 2. The incoming Ditto account matches the hashed owner of the previous active session.
   *
   * Any cross-account activation (`uid-A` -> `uid-B`), explicit sign-out
   * (`lastActiveAccountHash === null`), or disabled flag returns false so the
   * desktop shell still wipes local vaults before activating the next account.
   */
  shouldPreserveOnInitialActivation(incomingUid: string | null): boolean {
    if (!incomingUid || !isAccountId(incomingUid)) return false
    const state = this.readState()
    if (!state.enabled || !state.lastActiveAccountHash) return false
    return state.lastActiveAccountHash === hashDesktopAccountUid(incomingUid)
  }

  recordActiveAccount(
    uid: string,
    appVersion: string
  ): DesktopSessionPersistenceState {
    const current = this.readState()
    const next: DesktopSessionPersistenceState = {
      v: 1,
      enabled: current.enabled,
      lastActiveAccountHash: hashDesktopAccountUid(uid),
      lastAppVersion: appVersion.trim().slice(0, 64) || null,
      updatedAt: this.now().toISOString(),
    }
    this.writeState(next)
    return next
  }

  clearActiveAccount(): DesktopSessionPersistenceState {
    const current = this.readState()
    const next: DesktopSessionPersistenceState = {
      v: 1,
      enabled: current.enabled,
      lastActiveAccountHash: null,
      lastAppVersion: current.lastAppVersion,
      updatedAt: this.now().toISOString(),
    }
    this.writeState(next)
    return next
  }

  setEnabled(
    enabled: boolean,
    activeUid: string | null,
    appVersion: string
  ): DesktopSessionPersistenceState {
    const current = this.readState()
    let nextAccountHash: string | null = null
    if (enabled) {
      if (activeUid && isAccountId(activeUid)) {
        nextAccountHash = hashDesktopAccountUid(activeUid)
      } else {
        nextAccountHash = current.lastActiveAccountHash
      }
    }
    const next: DesktopSessionPersistenceState = {
      v: 1,
      enabled,
      lastActiveAccountHash: nextAccountHash,
      lastAppVersion:
        appVersion.trim().slice(0, 64) || current.lastAppVersion || null,
      updatedAt: this.now().toISOString(),
    }
    this.writeState(next)
    return next
  }

  private writeState(state: DesktopSessionPersistenceState): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const dirInfo = lstatSync(this.dir)
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      throw new Error("Desktop session persistence directory is invalid.")
    }
    try {
      const existing = lstatSync(this.file)
      if (existing.isSymbolicLink() || !existing.isFile()) {
        throw new Error("Refusing symlink at desktop session persistence path.")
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

    const tempFile = `${this.file}.${randomUUID()}.tmp`
    try {
      writeFileSync(tempFile, JSON.stringify(state), {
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
}
