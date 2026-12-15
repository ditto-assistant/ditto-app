/**
 * Machine-level chat connectors and per-account grants
 * (`desktop_machine_chat_connectors`).
 *
 * With the flag on, a low-level chat connector session (Discord,
 * Google Messages, Telegram) belongs to this computer rather than to whichever
 * Ditto account happens to be active. Ditto accounts reach a connector only
 * through a grant, and one connector can be granted to several accounts.
 * Switching the active Ditto account changes which grants apply; it never
 * signs a connector out. Revoking a grant takes effect on the next check,
 * which every local IPC call, cloud relay request and relay response makes.
 *
 * What is stored, in `<userData>/machine-connector-grants.json`:
 * - `enabled`: the last flag value the renderer reported, so a cold start
 *   enforces the same mode before `/api/v5/features` answers.
 * - `grants[service][accountHash]`: the ISO time the grant was made. Account
 *   ids are stored only as the same one-way hash `desktopSessionPersistence`
 *   uses; no raw uid, token, cookie or connector credential is ever written.
 * - `claimed[service]`: whether the service has had an owner. A connector
 *   session that predates the flag is granted to the first account that uses
 *   it while it is connected, once; after that only explicit grants count.
 *
 * The file is `0o600`, written by temp-file rename, and symlinks are refused,
 * like the other desktop state files. State is cached in memory and is the
 * source of truth for checks, so a revoke applies even if the disk write
 * fails afterwards.
 *
 * Threat model: grants decide which Ditto accounts, and the cloud agents
 * acting for them, can use a connector on this computer. They are not a
 * barrier against the person at the keyboard, who already controls the OS
 * keychain that holds the connector sessions.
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
import { isAccountId } from "./identity/accountVault"
import { hashDesktopAccountUid } from "./desktopSessionPersistence"

export const MACHINE_CONNECTOR_GRANTS_FILE = "machine-connector-grants.json"

/** Chat connectors whose sessions this computer holds and can share. */
export const MACHINE_CONNECTOR_SERVICES = [
  "discord",
  "googlemessages",
  "telegram",
  "linkedin",
] as const
export type MachineConnectorService =
  (typeof MACHINE_CONNECTOR_SERVICES)[number]

const ACCOUNT_HASH_RE = /^[a-f0-9]{32}$/
const MAX_GRANTS_PER_SERVICE = 64
/** Accounts one list call answers for; matches the renderer and preload. */
export const MAX_LISTED_ACCOUNTS = 64

export function isMachineConnectorService(
  value: unknown
): value is MachineConnectorService {
  return (
    typeof value === "string" &&
    (MACHINE_CONNECTOR_SERVICES as readonly string[]).includes(value)
  )
}

interface MachineConnectorGrantsState {
  readonly v: 1
  readonly enabled: boolean
  readonly grants: Record<MachineConnectorService, Record<string, string>>
  readonly claimed: Record<MachineConnectorService, boolean>
  readonly updatedAt: string | null
}

function emptyGrants(): Record<
  MachineConnectorService,
  Record<string, string>
> {
  return { discord: {}, googlemessages: {}, telegram: {}, linkedin: {} }
}

function emptyClaimed(): Record<MachineConnectorService, boolean> {
  return {
    discord: false,
    googlemessages: false,
    telegram: false,
    linkedin: false,
  }
}

function defaultState(): MachineConnectorGrantsState {
  return {
    v: 1,
    enabled: false,
    grants: emptyGrants(),
    claimed: emptyClaimed(),
    updatedAt: null,
  }
}

function parseState(value: unknown): MachineConnectorGrantsState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.v !== 1 || typeof record.enabled !== "boolean") return null
  const grants = emptyGrants()
  const claimed = emptyClaimed()
  const rawGrants =
    record.grants && typeof record.grants === "object"
      ? (record.grants as Record<string, unknown>)
      : {}
  const rawClaimed =
    record.claimed && typeof record.claimed === "object"
      ? (record.claimed as Record<string, unknown>)
      : {}
  for (const service of MACHINE_CONNECTOR_SERVICES) {
    const entries = rawGrants[service]
    if (entries && typeof entries === "object" && !Array.isArray(entries)) {
      for (const [hash, at] of Object.entries(entries)) {
        if (!ACCOUNT_HASH_RE.test(hash)) continue
        if (typeof at !== "string" || at.length > 64) continue
        grants[service][hash] = at
      }
    }
    claimed[service] =
      rawClaimed[service] === true || Object.keys(grants[service]).length > 0
  }
  return {
    v: 1,
    enabled: record.enabled,
    grants,
    claimed,
    updatedAt:
      typeof record.updatedAt === "string" && record.updatedAt.length <= 64
        ? record.updatedAt
        : null,
  }
}

function accountHash(uid: unknown): string | null {
  if (typeof uid !== "string" || !isAccountId(uid)) return null
  return hashDesktopAccountUid(uid)
}

export class MachineConnectorGrants {
  readonly file: string
  private cached: MachineConnectorGrantsState | null = null
  // A revoke applied in memory but not yet on disk, and whether the caller
  // has been told about it yet.
  private revokeDirty = false
  private unsavedRevoke = false

  constructor(
    readonly dir: string,
    private readonly now: () => Date = () => new Date(),
    private readonly log: (message: string, error?: unknown) => void = () => {}
  ) {
    this.file = join(dir, MACHINE_CONNECTOR_GRANTS_FILE)
  }

  private state(): MachineConnectorGrantsState {
    if (this.cached) return this.cached
    let next = defaultState()
    try {
      const info = lstatSync(this.file)
      if (!info.isSymbolicLink() && info.isFile()) {
        next = parseState(JSON.parse(readFileSync(this.file, "utf8"))) ?? next
      }
    } catch {
      // Missing or unreadable: machine mode stays off, no grants.
    }
    this.cached = next
    return next
  }

  isEnabled(): boolean {
    return this.state().enabled
  }

  /** Records the flag value the renderer resolved for the active account. */
  setEnabled(enabled: boolean): { enabled: boolean } {
    const current = this.state()
    if (current.enabled === enabled) return { enabled }
    this.commit({ ...current, enabled }, true)
    return { enabled }
  }

  isGranted(service: unknown, uid: unknown): boolean {
    if (!isMachineConnectorService(service)) return false
    const hash = accountHash(uid)
    return Boolean(hash && this.state().grants[service][hash])
  }

  isClaimed(service: MachineConnectorService): boolean {
    return this.state().claimed[service]
  }

  /**
   * Grants a connector that has never had an owner to `uid`. A connector
   * that has been claimed, granted or revoked before is never re-claimed, so
   * revoking every grant cannot be undone by simply using the connector.
   */
  claim(service: unknown, uid: unknown): boolean {
    if (!isMachineConnectorService(service)) return false
    if (this.isGranted(service, uid)) return true
    if (this.state().claimed[service]) return false
    return this.grant(service, uid)
  }

  grant(service: unknown, uid: unknown): boolean {
    if (!isMachineConnectorService(service)) return false
    const hash = accountHash(uid)
    if (!hash) return false
    const current = this.state()
    if (current.grants[service][hash]) return true
    if (Object.keys(current.grants[service]).length >= MAX_GRANTS_PER_SERVICE)
      return false
    const grants = {
      ...current.grants,
      [service]: {
        ...current.grants[service],
        [hash]: this.now().toISOString(),
      },
    }
    this.commit(
      {
        ...current,
        grants,
        claimed: { ...current.claimed, [service]: true },
      },
      true
    )
    return true
  }

  /** Takes effect for the very next check, even if persisting fails. */
  revoke(service: unknown, uid: unknown): boolean {
    if (!isMachineConnectorService(service)) return false
    const hash = accountHash(uid)
    if (!hash) return false
    const current = this.state()
    if (!current.grants[service][hash]) {
      // Nothing to remove, but an earlier revoke may still be unsaved: try
      // again so a retry does not report success while the disk disagrees.
      if (this.revokeDirty) this.commit(current, false)
      return false
    }
    const remaining = { ...current.grants[service] }
    delete remaining[hash]
    this.commit(
      {
        ...current,
        grants: { ...current.grants, [service]: remaining },
        claimed: { ...current.claimed, [service]: true },
      },
      false
    )
    return true
  }

  /** Revokes every grant `uid` holds, for when it signs out of this computer. */
  revokeAccount(uid: unknown): MachineConnectorService[] {
    const revoked: MachineConnectorService[] = []
    for (const service of MACHINE_CONNECTOR_SERVICES) {
      if (this.isGranted(service, uid) && this.revoke(service, uid))
        revoked.push(service)
    }
    return revoked
  }

  /**
   * True once after a revoke was applied in memory but could not be saved:
   * it holds until restart, when the stored grant would return.
   */
  takeUnsavedRevoke(): boolean {
    const unsaved = this.unsavedRevoke
    this.unsavedRevoke = false
    return unsaved
  }

  /** True while any revoke is applied in memory but not saved. */
  hasUnsavedRevoke(): boolean {
    return this.revokeDirty
  }

  grantedServices(uid: unknown): MachineConnectorService[] {
    return MACHINE_CONNECTOR_SERVICES.filter((service) =>
      this.isGranted(service, uid)
    )
  }

  private commit(next: MachineConnectorGrantsState, mustPersist: boolean) {
    const stamped: MachineConnectorGrantsState = {
      ...next,
      updatedAt: this.now().toISOString(),
    }
    const previous = this.cached
    // Memory first: a revoke is enforced even when the disk write fails. A
    // grant or mode change that cannot be saved is undone, so nothing is
    // authorized that a restart would forget.
    this.cached = stamped
    try {
      this.writeState(stamped)
      // The whole cached state is on disk now, earlier revokes included.
      this.revokeDirty = false
      this.unsavedRevoke = false
    } catch (error) {
      if (mustPersist) {
        this.cached = previous
        throw error
      }
      this.revokeDirty = true
      this.unsavedRevoke = true
      this.log("Failed to persist machine connector grants", error)
    }
  }

  private writeState(state: MachineConnectorGrantsState): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const dirInfo = lstatSync(this.dir)
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      throw new Error("Machine connector grants directory is invalid.")
    }
    try {
      const existing = lstatSync(this.file)
      if (existing.isSymbolicLink() || !existing.isFile()) {
        throw new Error("Refusing symlink at machine connector grants path.")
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

export type MachineConnectorGrantsRequest =
  | { method: "set-enabled"; enabled: boolean }
  | { method: "list"; uids: string[] }
  | { method: "grant" | "revoke"; service: string; uid: string }

export interface MachineConnectorGrantsListResult {
  enabled: boolean
  grants: Record<string, MachineConnectorService[]>
}

/**
 * The `desktop:connector-grants` IPC surface, separated from Electron so it
 * can be tested. `onChange(uid)` must re-evaluate every running consumer
 * (relay presence, open relay links, the renderer's view) for that account,
 * or for all accounts when uid is null.
 */
export function handleMachineConnectorGrantsCall(
  store: MachineConnectorGrants,
  method: unknown,
  args: unknown[],
  onChange: (uid: string | null) => void
): unknown {
  switch (method) {
    case "set-enabled": {
      if (typeof args[0] !== "boolean")
        throw new Error("Machine connector mode must be a boolean.")
      const before = store.isEnabled()
      const result = store.setEnabled(args[0])
      if (before !== result.enabled) onChange(null)
      return result
    }
    case "list": {
      const uids = Array.isArray(args[0])
        ? args[0].slice(0, MAX_LISTED_ACCOUNTS)
        : []
      const grants: Record<string, MachineConnectorService[]> = {}
      for (const uid of uids) {
        if (typeof uid === "string" && isAccountId(uid))
          grants[uid] = store.grantedServices(uid)
      }
      return { enabled: store.isEnabled(), grants }
    }
    case "grant":
    case "revoke": {
      const [service, uid] = args
      if (!isMachineConnectorService(service))
        throw new Error("Choose a chat app on this computer.")
      if (typeof uid !== "string" || !isAccountId(uid))
        throw new Error("Choose a Ditto account.")
      const changed =
        method === "grant"
          ? store.grant(service, uid)
          : store.revoke(service, uid)
      if (method === "grant" && !changed)
        throw new Error("Couldn't share this chat app with that account.")
      if (changed) onChange(uid)
      if (
        method === "revoke" &&
        (store.takeUnsavedRevoke() || store.hasUnsavedRevoke())
      )
        throw new Error(
          "Stopped sharing on this computer, but couldn't save it. Try again before restarting Ditto."
        )
      return { service, granted: store.isGranted(service, uid) }
    }
    default:
      throw new Error("Unsupported connector sharing operation.")
  }
}
