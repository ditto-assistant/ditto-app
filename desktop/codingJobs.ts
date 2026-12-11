/**
 * Main-process side of "Run Ditto coding jobs on this computer".
 *
 * - The opt-in is per Ditto account and off by default. It is stored as a
 *   one-way account hash in `coding-jobs.json` under userData, never as a uid
 *   or token, with the same symlink refusal and atomic 0o600 write as
 *   `desktopSessionPersistence.ts`.
 * - One `CodingJobsRelay` (desktop/runtime/src/coding-jobs-relay.cjs) bound to
 *   `LocalRuntime.jobs`. Neither is constructed until the account's opt-in is
 *   on and the renderer links, or Settings asks for status.
 * - `desktop:coding-jobs` IPC for the trusted app renderer, and
 *   `desktop:coding-jobs-event` pushes with output throttled per job.
 * - Views sent to the renderer carry project names, not paths, no proxy
 *   address, no error text, and the patch only on request.
 */
import { BrowserWindow, ipcMain } from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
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
import { basename, join } from "node:path"
import type {
  DesktopCodingJob,
  DesktopCodingJobHarness,
  DesktopCodingJobRoute,
  DesktopCodingJobsCapabilities,
  DesktopCodingJobsEvent,
  DesktopCodingJobsStatus,
  DesktopCodingJobStatus,
} from "../src/types/desktop"
import { hashDesktopAccountUid } from "./desktopSessionPersistence"
import { isAccountId } from "./identity/accountVault"

export const CODING_JOBS_CHANNEL = "desktop:coding-jobs"
export const CODING_JOBS_EVENT_CHANNEL = "desktop:coding-jobs-event"
export const CODING_JOBS_SETTINGS_FILE = "coding-jobs.json"
export const CODING_JOB_OUTPUT_TAIL_CHARS = 4_000
export const CODING_JOB_OUTPUT_PUSH_MS = 500
export const CODING_JOBS_STATUS_LIMIT = 20

const MAX_OPTED_IN_ACCOUNTS = 64
const MAX_TITLE_CHARS = 160
const MAX_TOKEN_CHARS = 16_384
const MAX_API_BASE_CHARS = 512
const MAX_ID_CHARS = 128
const ACCOUNT_HASH = /^[a-f0-9]{32}$/
const STATUSES = new Set<DesktopCodingJobStatus>([
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
])
const TERMINAL = new Set<DesktopCodingJobStatus>([
  "succeeded",
  "failed",
  "cancelled",
])

// --- Dispatcher and relay shapes (desktop/runtime/src/coding-jobs*.cjs) ---

/** A dispatcher snapshot; fields beyond these are ignored. */
export interface CodingJobSnapshot {
  id: string
  harness: string
  status: string
  prompt?: string
  workspace?: string | null
  origin?: { workflowId?: string; jobId?: string }
  inference?: {
    mode?: string
    route?: string | null
    model?: string | null
    reason?: string | null
  }
  isolation?: { branch?: string | null } | null
  createdAt: string
  startedAt?: string | null
  finishedAt?: string | null
  output?: string
  outputTruncated?: boolean
  tools?: number
  errorCode?: string | null
  result?: {
    branch?: string | null
    commit?: string | null
    baseCommit?: string | null
    stat?: string
    files?: { status?: string; path?: string }[]
    patch?: string
    patchTruncated?: boolean
  } | null
}

export interface CodingJobCapabilitiesSnapshot {
  harnesses?: {
    id: string
    name: string
    installed?: boolean
    dispatchable?: boolean
    cliproxy?: boolean
    /** The CLIProxy model an "auto" job would get now; null: own sign-in. */
    cliproxyModel?: string | null
    detail?: string
  }[]
  inference?: {
    cliproxy?: {
      state?: string
      available?: boolean
      models?: readonly string[]
      detail?: string
    }
  }
  workspaces?: string[]
  active?: number
  queued?: number
}

export type CodingJobMessage =
  | { type: "job"; job: CodingJobSnapshot }
  | { type: "output"; id: string; delta?: string }

export interface CodingJobDispatcherLike {
  list(filter?: { account?: string }): CodingJobSnapshot[]
  get(id: string): CodingJobSnapshot | null
  cancel(id: string): boolean
  capabilities(): Promise<CodingJobCapabilitiesSnapshot>
  on(listener: (message: CodingJobMessage) => void): () => void
  dispatchRelayAction(
    name: string,
    args: unknown,
    options: { allowDispatch: boolean; apiBase: string }
  ): Promise<unknown>
}

export interface CodingJobsRuntimeLike {
  jobs: CodingJobDispatcherLike
}

interface RelayStatus {
  leaseID: string
  connected: boolean
}

export interface CodingJobsRelayLike {
  uid: string
  status(): RelayStatus
  link(uid: string, token: string, base: string): Promise<RelayStatus>
  stop(options?: { clearSeen?: boolean }): RelayStatus
}

export type CodingJobsRelayConstructor = new (options: {
  dispatcher: CodingJobDispatcherLike
  enabled: (uid: string) => boolean
  accountKey: (uid: string) => string
  onChange: (status: RelayStatus) => void
  allowLocal: boolean
}) => CodingJobsRelayLike

// --- Opt-in store ---

interface CodingJobsSettingsState {
  readonly v: 1
  /** One-way hashes of the accounts that turned coding jobs on. */
  readonly accounts: readonly string[]
}

const DEFAULT_SETTINGS: CodingJobsSettingsState = { v: 1, accounts: [] }

function parseSettings(value: unknown): CodingJobsSettingsState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.v !== 1 || !Array.isArray(record.accounts)) return null
  const accounts = record.accounts.filter(
    (entry): entry is string =>
      typeof entry === "string" && ACCOUNT_HASH.test(entry)
  )
  return {
    v: 1,
    accounts: [...new Set(accounts)].slice(-MAX_OPTED_IN_ACCOUNTS),
  }
}

/** Per-account opt-in, default off. Unreadable state reads as off. */
export class CodingJobsSettings {
  readonly file: string
  private cached: CodingJobsSettingsState | undefined

  constructor(readonly dir: string) {
    this.file = join(dir, CODING_JOBS_SETTINGS_FILE)
  }

  private read(): CodingJobsSettingsState {
    if (this.cached) return this.cached
    let state = DEFAULT_SETTINGS
    try {
      const info = lstatSync(this.file)
      if (!info.isSymbolicLink() && info.isFile()) {
        state =
          parseSettings(JSON.parse(readFileSync(this.file, "utf8"))) ??
          DEFAULT_SETTINGS
      }
    } catch {
      state = DEFAULT_SETTINGS
    }
    this.cached = state
    return state
  }

  isEnabled(uid: string | null | undefined): boolean {
    if (!isAccountId(uid)) return false
    return this.read().accounts.includes(hashDesktopAccountUid(uid))
  }

  setEnabled(uid: string, enabled: boolean): boolean {
    if (!isAccountId(uid)) throw new Error("Invalid Ditto account.")
    const hash = hashDesktopAccountUid(uid)
    const others = this.read().accounts.filter((entry) => entry !== hash)
    const next: CodingJobsSettingsState = {
      v: 1,
      accounts: (enabled ? [...others, hash] : others).slice(
        -MAX_OPTED_IN_ACCOUNTS
      ),
    }
    this.write(next)
    this.cached = next
    return enabled
  }

  private write(state: CodingJobsSettingsState): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const dirInfo = lstatSync(this.dir)
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory())
      throw new Error("Coding jobs settings directory is invalid.")
    try {
      const existing = lstatSync(this.file)
      if (existing.isSymbolicLink() || !existing.isFile())
        throw new Error("Refusing a non-file at the coding jobs settings path.")
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error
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

// --- Views ---

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value ? value : null
}

function routeOf(value: unknown): DesktopCodingJobRoute | null {
  return value === "cliproxy" || value === "subscription" ? value : null
}

function titleOf(prompt: unknown): string {
  if (typeof prompt !== "string") return ""
  const line =
    prompt
      .split("\n")
      .map((part) => part.replace(/\s+/g, " ").trim())
      .find(Boolean) ?? ""
  return line.length > MAX_TITLE_CHARS
    ? `${line.slice(0, MAX_TITLE_CHARS - 1)}…`
    : line
}

/** A dispatcher snapshot reduced to what Desktop's UI shows. */
export function toCodingJobView(
  snapshot: CodingJobSnapshot,
  { includePatch = false }: { includePatch?: boolean } = {}
): DesktopCodingJob {
  const output = typeof snapshot.output === "string" ? snapshot.output : ""
  const raw = snapshot.result
  const status = STATUSES.has(snapshot.status as DesktopCodingJobStatus)
    ? (snapshot.status as DesktopCodingJobStatus)
    : "failed"
  const origin: DesktopCodingJob["origin"] = {}
  if (typeof snapshot.origin?.workflowId === "string")
    origin.workflowId = snapshot.origin.workflowId
  if (typeof snapshot.origin?.jobId === "string")
    origin.jobId = snapshot.origin.jobId
  const result: DesktopCodingJob["result"] = raw
    ? {
        branch: stringOrNull(raw.branch),
        commit: stringOrNull(raw.commit),
        baseCommit: stringOrNull(raw.baseCommit),
        stat: typeof raw.stat === "string" ? raw.stat : "",
        files: (Array.isArray(raw.files) ? raw.files : [])
          .filter((file) => typeof file?.path === "string")
          .map((file) => ({
            status: typeof file.status === "string" ? file.status : "",
            path: file.path as string,
          })),
        ...(includePatch
          ? {
              patch: typeof raw.patch === "string" ? raw.patch : "",
              patchTruncated: Boolean(raw.patchTruncated),
            }
          : {}),
      }
    : null
  return {
    id: snapshot.id,
    harness: snapshot.harness,
    status,
    title: titleOf(snapshot.prompt),
    workspaceName: snapshot.workspace ? basename(snapshot.workspace) : null,
    origin,
    inference: {
      mode: snapshot.inference?.mode ?? "auto",
      route: routeOf(snapshot.inference?.route),
      model: stringOrNull(snapshot.inference?.model),
      reason: stringOrNull(snapshot.inference?.reason),
    },
    branch: result?.branch ?? stringOrNull(snapshot.isolation?.branch),
    createdAt: snapshot.createdAt,
    startedAt: snapshot.startedAt ?? null,
    finishedAt: snapshot.finishedAt ?? null,
    output: output.slice(-CODING_JOB_OUTPUT_TAIL_CHARS),
    outputTruncated:
      Boolean(snapshot.outputTruncated) ||
      output.length > CODING_JOB_OUTPUT_TAIL_CHARS,
    tools: Number.isFinite(snapshot.tools) ? Number(snapshot.tools) : 0,
    errorCode: stringOrNull(snapshot.errorCode),
    result,
  }
}

/** Capabilities without binary paths, folder paths or the proxy address. */
export function toCodingJobsCapabilitiesView(
  raw: CodingJobCapabilitiesSnapshot
): DesktopCodingJobsCapabilities {
  const proxy = raw.inference?.cliproxy
  const available = proxy?.available === true
  const harnesses: DesktopCodingJobHarness[] = (raw.harnesses ?? []).map(
    (harness) => {
      const ready = harness.dispatchable === true
      return {
        id: harness.id,
        name: harness.name,
        installed: harness.installed === true,
        ready,
        route: ready
          ? harness.cliproxyModel
            ? "cliproxy"
            : "subscription"
          : null,
        detail: typeof harness.detail === "string" ? harness.detail : "",
      }
    }
  )
  return {
    harnesses,
    cliproxy: {
      state: typeof proxy?.state === "string" ? proxy.state : "unknown",
      available,
      modelCount: Array.isArray(proxy?.models) ? proxy.models.length : 0,
      detail: typeof proxy?.detail === "string" ? proxy.detail : "",
    },
    workspaces: (raw.workspaces ?? [])
      .filter((folder) => typeof folder === "string" && folder)
      .map((folder) => ({ name: basename(folder) })),
    active: Number(raw.active) || 0,
    queued: Number(raw.queued) || 0,
  }
}

// --- Output throttle ---

/**
 * At most one flush per `intervalMs` per key: the first change flushes at
 * once, later ones within the window coalesce into one trailing flush.
 */
export class OutputThrottle {
  private readonly entries = new Map<
    string,
    { last: number; timer: ReturnType<typeof setTimeout> | undefined }
  >()

  constructor(
    private readonly flush: (id: string) => void,
    private readonly intervalMs = CODING_JOB_OUTPUT_PUSH_MS,
    private readonly now: () => number = () => Date.now()
  ) {}

  push(id: string): void {
    const entry = this.entries.get(id) ?? {
      last: Number.NEGATIVE_INFINITY,
      timer: undefined,
    }
    this.entries.set(id, entry)
    if (entry.timer !== undefined) return
    const wait = entry.last + this.intervalMs - this.now()
    if (wait <= 0) {
      entry.last = this.now()
      this.flush(id)
      return
    }
    entry.timer = setTimeout(() => {
      entry.timer = undefined
      entry.last = this.now()
      this.flush(id)
    }, wait)
  }

  clear(id: string): void {
    const entry = this.entries.get(id)
    if (entry?.timer !== undefined) clearTimeout(entry.timer)
    this.entries.delete(id)
  }

  dispose(): void {
    for (const id of [...this.entries.keys()]) this.clear(id)
  }
}

// --- IPC ---

export interface CodingJobsOptions {
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isQuitting: () => boolean
  isAppContents: (contents: WebContents) => boolean
  logError: (message: string, error?: unknown) => void
  userDataDir: () => string
  /** Returns the shared LocalRuntime, constructing it if needed. */
  getRuntime: () => CodingJobsRuntimeLike
  /** Returns the LocalRuntime only if it already exists. */
  peekRuntime: () => CodingJobsRuntimeLike | undefined
  loadRelay: () => CodingJobsRelayConstructor
  allowLocal: boolean
}

export interface CodingJobsHandle {
  /** Follow a dispatcher's events; called when LocalRuntime is created. */
  attach(jobs: CodingJobDispatcherLike): void
  /** Disconnects for sign-out or an account switch. */
  unlinkAll(): void
  /** Stops the relay and event pushes; call before LocalRuntime.close(). */
  shutdown(): void
}

type Reply = { ok: true; value: unknown } | { ok: false; code: string }

const invalid: Reply = { ok: false, code: "invalid-operation" }

function shortString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max
}

export function registerCodingJobs(
  options: CodingJobsOptions
): CodingJobsHandle {
  let settings: CodingJobsSettings | undefined
  let settingsDir = ""
  let relay: CodingJobsRelayLike | undefined
  let attached: CodingJobDispatcherLike | undefined
  let detach: (() => void) | undefined
  let shutDown = false

  const getSettings = () => {
    const dir = options.userDataDir()
    if (!settings || settingsDir !== dir) {
      settings = new CodingJobsSettings(dir)
      settingsDir = dir
    }
    return settings
  }

  const enabledFor = (uid: string) => {
    if (shutDown || options.isQuitting()) return false
    try {
      return getSettings().isEnabled(uid)
    } catch {
      return false
    }
  }

  const broadcast = (payload: DesktopCodingJobsEvent) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && options.isAppContents(window.webContents))
        window.webContents.send(CODING_JOBS_EVENT_CHANNEL, payload)
    }
  }

  const throttle = new OutputThrottle((id) => {
    const snapshot = attached?.get(id)
    if (!snapshot) return
    const view = toCodingJobView(snapshot)
    broadcast({
      type: "output",
      id,
      output: view.output,
      outputTruncated: view.outputTruncated,
    })
  })

  const attach = (jobs: CodingJobDispatcherLike) => {
    if (shutDown || attached === jobs) return
    detach?.()
    throttle.dispose()
    attached = jobs
    detach = jobs.on((message) => {
      if (message.type === "output") {
        if (typeof message.id === "string") throttle.push(message.id)
        return
      }
      if (message.type !== "job" || !message.job) return
      const view = toCodingJobView(message.job)
      if (TERMINAL.has(view.status)) throttle.clear(view.id)
      broadcast({ type: "job", job: view })
    })
  }

  const runtime = () => {
    const current = options.getRuntime()
    attach(current.jobs)
    return current
  }

  const connectedFor = (uid: unknown) =>
    Boolean(relay && relay.uid === uid && relay.status().connected)

  const stopRelay = () => {
    relay?.stop({ clearSeen: true })
  }

  const getRelay = () => {
    if (!relay) {
      const CodingJobsRelay = options.loadRelay()
      relay = new CodingJobsRelay({
        dispatcher: runtime().jobs,
        enabled: enabledFor,
        accountKey: hashDesktopAccountUid,
        allowLocal: options.allowLocal,
        onChange: (status) =>
          broadcast({ type: "relay", connected: status.connected }),
      })
    }
    return relay
  }

  const perform = async (method: unknown, args: unknown[]): Promise<Reply> => {
    switch (method) {
      case "status": {
        const [uid] = args
        if (!shortString(uid, MAX_ID_CHARS)) return invalid
        const jobs = runtime().jobs
        let capabilities: DesktopCodingJobsCapabilities | null = null
        try {
          capabilities = toCodingJobsCapabilitiesView(await jobs.capabilities())
        } catch (error) {
          options.logError("Coding job capabilities failed", error)
        }
        const value: DesktopCodingJobsStatus = {
          enabled: enabledFor(uid),
          connected: connectedFor(uid),
          capabilities,
          // Only the signed-in account's jobs (cloud-started jobs carry its hash).
          jobs: jobs
            .list({ account: hashDesktopAccountUid(uid) })
            .map((snapshot) => toCodingJobView(snapshot))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, CODING_JOBS_STATUS_LIMIT),
        }
        return { ok: true, value }
      }
      case "set-enabled": {
        const [uid, enabled] = args
        if (
          !shortString(uid, MAX_ID_CHARS) ||
          !isAccountId(uid) ||
          typeof enabled !== "boolean"
        )
          return invalid
        getSettings().setEnabled(uid, enabled)
        if (!enabled && relay?.uid === uid) stopRelay()
        // The renderer's controller relinks (or stays unlinked) on this.
        broadcast({ type: "settings" })
        return {
          ok: true,
          value: { enabled: enabledFor(uid), connected: connectedFor(uid) },
        }
      }
      case "link": {
        const [uid, token, apiBase] = args
        if (
          !shortString(uid, MAX_ID_CHARS) ||
          !shortString(token, MAX_TOKEN_CHARS) ||
          !shortString(apiBase, MAX_API_BASE_CHARS)
        )
          return invalid
        if (!enabledFor(uid)) {
          // Off: nothing is constructed, and any earlier link is dropped.
          stopRelay()
          return { ok: true, value: { enabled: false, connected: false } }
        }
        try {
          const status = await getRelay().link(uid, token, apiBase)
          return {
            ok: true,
            value: { enabled: enabledFor(uid), connected: status.connected },
          }
        } catch (error) {
          options.logError("Coding jobs relay link failed", error)
          return { ok: false, code: "link-failed" }
        }
      }
      case "unlink": {
        const [uid] = args
        if (uid !== undefined && !shortString(uid, MAX_ID_CHARS)) return invalid
        if (relay && (uid === undefined || !relay.uid || relay.uid === uid))
          stopRelay()
        return { ok: true, value: { connected: connectedFor(uid) } }
      }
      case "cancel": {
        const [id] = args
        if (!shortString(id, MAX_ID_CHARS)) return invalid
        // Nothing to cancel before the runtime exists.
        const current = options.peekRuntime()
        if (current) attach(current.jobs)
        return {
          ok: true,
          value: { cancelled: current ? current.jobs.cancel(id) : false },
        }
      }
      case "job": {
        const [id] = args
        if (!shortString(id, MAX_ID_CHARS)) return invalid
        const snapshot = runtime().jobs.get(id)
        return {
          ok: true,
          value: snapshot
            ? toCodingJobView(snapshot, { includePatch: true })
            : null,
        }
      }
    }
    return invalid
  }

  ipcMain.handle(
    CODING_JOBS_CHANNEL,
    async (event, method: unknown, ...args: unknown[]): Promise<Reply> => {
      if (shutDown || options.isQuitting() || !options.trustedSender(event))
        return { ok: false, code: "unauthorized" }
      try {
        return await perform(method, args)
      } catch (error) {
        options.logError("Coding jobs operation failed", error)
        return { ok: false, code: "coding-jobs-failed" }
      }
    }
  )

  return {
    attach,
    unlinkAll: stopRelay,
    shutdown() {
      if (shutDown) return
      shutDown = true
      stopRelay()
      relay = undefined
      detach?.()
      detach = undefined
      attached = undefined
      throttle.dispose()
    },
  }
}
