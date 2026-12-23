/**
 * Non-sensitive local state and policy store for Ditto Desktop's Instagram
 * Chrome-profile connection (DITTO-3681).
 *
 * Hard security invariant:
 * - Instagram credentials and session cookies NEVER leave Ditto Desktop's
 *   dedicated local Chrome profile (`browser-profile`).
 * - This store persists ONLY sanitized metadata (`account.username`,
 *   `account.name`, `connectedAt`) and user safety policy (`writeApprovalMode`,
 *   `requireUserPresence`), refusing any object containing forbidden cookie or
 *   credential keys.
 * - Uses `0o700` directory + `0o600` atomic temp-file write + rename and
 *   refuses symlinks.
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
import type { XWriteApprovalMode } from "./xLocalVault"

export const INSTAGRAM_LOCAL_DIR = "instagram-local"
export const INSTAGRAM_LOCAL_STATE_FILE = "instagram-state.json"

export type InstagramWriteApprovalMode = XWriteApprovalMode

export interface InstagramLocalSessionPolicy {
  readonly requireUserPresence: boolean
  readonly writeApprovalMode: InstagramWriteApprovalMode
}

export const DEFAULT_INSTAGRAM_LOCAL_POLICY: InstagramLocalSessionPolicy = {
  requireUserPresence: false,
  writeApprovalMode: "always_ask",
}

export interface InstagramLocalAccountMetadata {
  readonly username: string
  readonly name: string
  readonly profileUrl?: string
}

export interface InstagramLocalSessionRecord {
  readonly connectedAt: string
  readonly account: InstagramLocalAccountMetadata
  readonly policy: InstagramLocalSessionPolicy
}

interface StoredInstagramStateEnvelope {
  readonly v: 1
  readonly account: InstagramLocalAccountMetadata
  readonly connectedAt: string
  readonly policy: InstagramLocalSessionPolicy
}

export const INSTAGRAM_FORBIDDEN_CREDENTIAL_KEYS: ReadonlySet<string> = new Set(
  [
    "sessionid",
    "session_id",
    "csrftoken",
    "csrf_token",
    "ds_user_id",
    "rur",
    "mid",
    "ig_did",
    "shbid",
    "shbts",
    "datr",
    "ig_nrcb",
    "ig_session",
    "cookie",
    "cookies",
    "password",
    "passwd",
    "passkey",
    "token",
    "access_token",
    "refresh_token",
    "oauth_token",
    "authorization",
    "bearer",
    "session_secret",
    "auth_token",
    "ct0",
  ]
)

const INSTAGRAM_HANDLE_REGEX = /^[A-Za-z0-9._]{1,30}$/

export function isValidInstagramUsername(raw: string): boolean {
  const cleaned = raw.trim().replace(/^@/, "")
  if (!INSTAGRAM_HANDLE_REGEX.test(cleaned)) return false
  if (
    cleaned.startsWith(".") ||
    cleaned.endsWith(".") ||
    cleaned.includes("..")
  ) {
    return false
  }
  return true
}

export function normalizeInstagramUsername(raw: string): string {
  const cleaned = raw.trim().replace(/^@/, "")
  return isValidInstagramUsername(cleaned) ? cleaned : ""
}

export function containsForbiddenInstagramSecretKey(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false
  if (Array.isArray(raw)) {
    return raw.some((item) => containsForbiddenInstagramSecretKey(item))
  }
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (INSTAGRAM_FORBIDDEN_CREDENTIAL_KEYS.has(key.toLowerCase().trim())) {
      return true
    }
    if (containsForbiddenInstagramSecretKey(value)) {
      return true
    }
  }
  return false
}

function isAccountMetadata(
  value: unknown
): value is InstagramLocalAccountMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.username === "string" &&
    isValidInstagramUsername(record.username) &&
    typeof record.name === "string" &&
    record.name.length <= 256 &&
    (record.profileUrl === undefined ||
      (typeof record.profileUrl === "string" &&
        record.profileUrl.startsWith("https://www.instagram.com/")))
  )
}

function parsePolicy(value: unknown): InstagramLocalSessionPolicy {
  // Fail closed when stored policy is malformed.
  const failClosed: InstagramLocalSessionPolicy = {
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

function isStoredEnvelope(
  value: unknown
): value is StoredInstagramStateEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  if (containsForbiddenInstagramSecretKey(value)) return false
  const record = value as Record<string, unknown>
  return (
    record.v === 1 &&
    isAccountMetadata(record.account) &&
    typeof record.connectedAt === "string" &&
    record.connectedAt.length > 0
  )
}

export class InstagramLocalStateStore {
  readonly file: string

  constructor(readonly dir: string) {
    this.file = join(dir, INSTAGRAM_LOCAL_STATE_FILE)
  }

  read(): InstagramLocalSessionRecord | null {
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
    if (!isStoredEnvelope(parsed)) return null
    return {
      connectedAt: parsed.connectedAt,
      account: { ...parsed.account },
      policy: parsePolicy(parsed.policy),
    }
  }

  save(record: InstagramLocalSessionRecord): void {
    if (containsForbiddenInstagramSecretKey(record)) {
      throw new Error(
        "Refused to store Instagram credentials or cookies outside the local Chrome profile."
      )
    }
    if (!isAccountMetadata(record.account)) {
      throw new Error("Invalid Instagram account metadata.")
    }

    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const dirInfo = lstatSync(this.dir)
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      throw new Error("Instagram local state directory is invalid.")
    }
    try {
      const existing = lstatSync(this.file)
      if (existing.isSymbolicLink() || !existing.isFile()) {
        throw new Error("Refusing symlink at Instagram local state path.")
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

    const username = normalizeInstagramUsername(record.account.username)
    const envelope: StoredInstagramStateEnvelope = {
      v: 1,
      account: {
        username,
        name: record.account.name.trim() || username,
        profileUrl: `https://www.instagram.com/${username}/`,
      },
      connectedAt: record.connectedAt,
      policy: parsePolicy(record.policy),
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
