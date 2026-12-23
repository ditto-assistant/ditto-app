/**
 * Main-process side of "Let Ditto start coding sessions on this computer"
 * (host protocol v1.2; see docs/desktop-session-start.md).
 *
 * - The opt-in is per Ditto account and off by default. It is stored as a
 *   one-way account hash in `session-start.json` under userData, never as a
 *   uid or token, with the same symlink refusal and atomic 0o600 write as
 *   `desktopSessionPersistence.ts`.
 * - One `SessionStartHost` (desktop/runtime/src/session-start.cjs). The host
 *   connection (devices.cjs) advertises it and hands it `session.start`
 *   frames; it runs the bundled Ditto CLI for the inventory and each start.
 * - `desktop:session-start` IPC for the trusted app renderer, and a
 *   `desktop:session-start-event` push when anything it shows changed.
 */
import { BrowserWindow, dialog, ipcMain } from "electron"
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
import { hostname } from "node:os"
import { isAbsolute, join } from "node:path"
import type {
  DesktopFleetGrant,
  DesktopSessionStartInventory,
  DesktopSessionStartPermissionMode,
  DesktopSessionStartSession,
  DesktopSessionStartStatus,
} from "../src/types/desktop"
import { hashDesktopAccountUid } from "./desktopSessionPersistence"
import { isAccountId } from "./identity/accountVault"

export const SESSION_START_CHANNEL = "desktop:session-start"
export const SESSION_START_EVENT_CHANNEL = "desktop:session-start-event"
export const SESSION_START_SETTINGS_FILE = "session-start.json"
/** Successful starts, so a redelivered request id never starts twice. */
export const SESSION_START_STATE_FILE = "session-start-requests.json"
export const SESSION_START_PERMISSION_MODES: readonly DesktopSessionStartPermissionMode[] =
  ["default", "acceptEdits", "bypass"]
export const SESSION_START_MAX_PROJECTS = 32

const MAX_OPTED_IN_ACCOUNTS = 64
const ACCOUNT_HASH = /^[a-f0-9]{32}$/
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

class ProjectLimitError extends Error {
  constructor() {
    super(`At most ${SESSION_START_MAX_PROJECTS} project folders are allowed.`)
  }
}

// --- Runtime host shape (desktop/runtime/src/session-start.cjs) ---

export interface SessionStartHostStatus {
  enabled: boolean
  cliAvailable: boolean
  cliVersion: string | null
  inventoryState: DesktopSessionStartStatus["inventoryState"]
  inventory: DesktopSessionStartInventory | null
  connected: boolean
  sessions: DesktopSessionStartSession[]
}

export interface SessionStartHostLike {
  status(): SessionStartHostStatus
  refresh(options?: { force?: boolean }): Promise<void>
  noteFocus(): Promise<void>
  settingsChanged(): Promise<void>
  stop(requestId: string): boolean
  stopAll(): void
  close(): void
}

export type SessionStartHostConstructor = new (options: {
  isEnabled: () => boolean
  projects: () => string[]
  fleetGrant: () => DesktopFleetGrant | null
  permissionCap: () => DesktopSessionStartPermissionMode
  stateFile: string
  log: (message: string, error?: unknown) => void
  onChange: () => void
}) => SessionStartHostLike

// --- Opt-in store ---

interface SessionStartSettingsState {
  readonly v: 1
  /** One-way hashes of the accounts that turned session starts on. */
  readonly accounts: readonly string[]
  readonly fleet?: Readonly<Record<string, DesktopFleetGrant>>
  /**
   * The most permissive mode each account lets Ditto start sessions with.
   * Absent: "default" (sessions ask before acting).
   */
  readonly modes?: Readonly<Record<string, DesktopSessionStartPermissionMode>>
  /** Extra approved local project folders per account. */
  readonly projects?: Readonly<Record<string, readonly string[]>>
}

const DEFAULT_SETTINGS: SessionStartSettingsState = { v: 1, accounts: [] }

function isProjectPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    isAbsolute(value) &&
    !/[\r\n\0]/.test(value)
  )
}

function pruneProjects(
  projects: Readonly<Record<string, readonly string[]>>,
  keptAccounts: readonly string[]
): Record<string, readonly string[]> {
  const keptSet = new Set(keptAccounts)
  const entries = Object.entries(projects).filter(
    ([hash, list]) => ACCOUNT_HASH.test(hash) && list.length > 0
  )
  if (entries.length <= MAX_OPTED_IN_ACCOUNTS) {
    return Object.fromEntries(entries)
  }
  const active = entries.filter(([hash]) => keptSet.has(hash))
  const inactiveBudget = MAX_OPTED_IN_ACCOUNTS - active.length
  const inactive =
    inactiveBudget > 0
      ? entries.filter(([hash]) => !keptSet.has(hash)).slice(-inactiveBudget)
      : []
  return Object.fromEntries([...active, ...inactive])
}

function isPermissionMode(
  value: unknown
): value is DesktopSessionStartPermissionMode {
  return (
    typeof value === "string" &&
    (SESSION_START_PERMISSION_MODES as readonly string[]).includes(value)
  )
}

function parseGrant(value: unknown): DesktopFleetGrant | null {
  if (!value || typeof value !== "object") return null
  const { orgId, workflowId, projectPath } = value as Partial<DesktopFleetGrant>
  if (
    typeof orgId !== "string" ||
    !UUID.test(orgId) ||
    typeof workflowId !== "string" ||
    !UUID.test(workflowId) ||
    typeof projectPath !== "string" ||
    !isAbsolute(projectPath) ||
    /[\r\n]/.test(projectPath)
  )
    return null
  return {
    orgId: orgId.toLowerCase(),
    workflowId: workflowId.toLowerCase(),
    projectPath,
  }
}

function parseSettings(value: unknown): SessionStartSettingsState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.v !== 1 || !Array.isArray(record.accounts)) return null
  const accounts = record.accounts.filter(
    (entry): entry is string =>
      typeof entry === "string" && ACCOUNT_HASH.test(entry)
  )
  const kept = [...new Set(accounts)].slice(-MAX_OPTED_IN_ACCOUNTS)
  const modes: Record<string, DesktopSessionStartPermissionMode> = {}
  if (record.modes && typeof record.modes === "object")
    for (const [hash, mode] of Object.entries(record.modes))
      if (kept.includes(hash) && isPermissionMode(mode) && mode !== "default")
        modes[hash] = mode
  const fleet: Record<string, DesktopFleetGrant> = {}
  if (record.fleet && typeof record.fleet === "object")
    for (const [hash, raw] of Object.entries(record.fleet)) {
      const grant = parseGrant(raw)
      if (kept.includes(hash) && grant) fleet[hash] = grant
    }
  const rawProjects: Record<string, readonly string[]> = {}
  if (
    record.projects &&
    typeof record.projects === "object" &&
    !Array.isArray(record.projects)
  ) {
    for (const [hash, raw] of Object.entries(record.projects)) {
      if (!ACCOUNT_HASH.test(hash) || !Array.isArray(raw)) continue
      const list = [...new Set(raw.filter(isProjectPath))].slice(
        0,
        SESSION_START_MAX_PROJECTS
      )
      if (list.length > 0) rawProjects[hash] = list
    }
  }
  const projects = pruneProjects(rawProjects, kept)
  return { v: 1, accounts: kept, modes, fleet, projects }
}

/** Per-account opt-in, default off. Unreadable state reads as off. */
export class SessionStartSettings {
  readonly file: string
  private cached: SessionStartSettingsState | undefined

  constructor(readonly dir: string) {
    this.file = join(dir, SESSION_START_SETTINGS_FILE)
  }

  private read(): SessionStartSettingsState {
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
    const accounts = (enabled ? [...others, hash] : others).slice(
      -MAX_OPTED_IN_ACCOUNTS
    )
    // Turning it off also drops any raised permission mode.
    const modes = Object.fromEntries(
      Object.entries(this.read().modes ?? {}).filter(
        ([entry]) => accounts.includes(entry) && (enabled || entry !== hash)
      )
    )
    const fleet = Object.fromEntries(
      Object.entries(this.read().fleet ?? {}).filter(([entry]) =>
        accounts.includes(entry)
      )
    )
    const projects = pruneProjects(this.read().projects ?? {}, accounts)
    const next: SessionStartSettingsState = {
      v: 1,
      accounts,
      modes,
      fleet,
      projects,
    }
    this.write(next)
    this.cached = next
    return enabled
  }

  projects(uid: string | null | undefined): readonly string[] {
    if (!isAccountId(uid)) return []
    return [...(this.read().projects?.[hashDesktopAccountUid(uid)] ?? [])]
  }

  addProject(uid: string, projectPath: string): readonly string[] {
    if (!isAccountId(uid)) throw new Error("Invalid Ditto account.")
    if (!isProjectPath(projectPath)) throw new Error("Invalid project path.")
    const hash = hashDesktopAccountUid(uid)
    const current = this.read()
    const existing = current.projects?.[hash] ?? []
    if (existing.includes(projectPath)) return [...existing]
    if (existing.length >= SESSION_START_MAX_PROJECTS) {
      throw new ProjectLimitError()
    }
    const updated = [...existing, projectPath]
    const projects = pruneProjects(
      { ...current.projects, [hash]: updated },
      current.accounts
    )
    const next: SessionStartSettingsState = { ...current, projects }
    this.write(next)
    this.cached = next
    return [...updated]
  }

  removeProject(uid: string, projectPath: string): boolean {
    if (!isAccountId(uid)) throw new Error("Invalid Ditto account.")
    if (!isProjectPath(projectPath)) throw new Error("Invalid project path.")
    const hash = hashDesktopAccountUid(uid)
    const current = this.read()
    const existing = current.projects?.[hash] ?? []
    if (!existing.includes(projectPath)) return false
    const remaining = existing.filter((entry) => entry !== projectPath)
    const projects = { ...current.projects }
    if (remaining.length > 0) projects[hash] = remaining
    else delete projects[hash]
    const next: SessionStartSettingsState = { ...current, projects }
    this.write(next)
    this.cached = next
    return true
  }

  permissionMode(
    uid: string | null | undefined
  ): DesktopSessionStartPermissionMode {
    if (!this.isEnabled(uid)) return "default"
    return (
      this.read().modes?.[hashDesktopAccountUid(uid as string)] ?? "default"
    )
  }

  setPermissionMode(
    uid: string,
    mode: DesktopSessionStartPermissionMode
  ): DesktopSessionStartPermissionMode {
    if (!isAccountId(uid)) throw new Error("Invalid Ditto account.")
    if (!isPermissionMode(mode)) throw new Error("Invalid permission mode.")
    if (!this.isEnabled(uid))
      throw new Error("Turn on coding sessions before changing permissions.")
    const hash = hashDesktopAccountUid(uid)
    const modes = { ...this.read().modes }
    if (mode === "default") delete modes[hash]
    else modes[hash] = mode
    const next: SessionStartSettingsState = { ...this.read(), modes }
    this.write(next)
    this.cached = next
    return mode
  }

  fleetGrant(uid: string | null): DesktopFleetGrant | null {
    if (!uid || !this.isEnabled(uid)) return null
    return this.read().fleet?.[hashDesktopAccountUid(uid)] ?? null
  }

  setFleetGrant(uid: string, grant: DesktopFleetGrant | null) {
    if (!this.isEnabled(uid)) throw new Error("Enable coding sessions first.")
    const hash = hashDesktopAccountUid(uid)
    const fleet = { ...this.read().fleet }
    if (grant) fleet[hash] = grant
    else delete fleet[hash]
    const next = { ...this.read(), fleet }
    this.write(next)
    this.cached = next
  }

  private write(state: SessionStartSettingsState): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const dirInfo = lstatSync(this.dir)
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory())
      throw new Error("Session start settings directory is invalid.")
    try {
      const existing = lstatSync(this.file)
      if (existing.isSymbolicLink() || !existing.isFile())
        throw new Error(
          "Refusing a non-file at the session start settings path."
        )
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

/** The machine name the host connection reports in its hello. */
export function machineName(): string {
  return hostname().replace(/\.local$/, "")
}

/** A runtime status reduced to what Settings shows for one account. */
export function toSessionStartView(
  host: SessionStartHostStatus | null,
  enabled: boolean,
  permissionMode: DesktopSessionStartPermissionMode = "default",
  projectPaths: readonly string[] = []
): DesktopSessionStartStatus {
  return {
    enabled,
    permissionMode: enabled ? permissionMode : "default",
    machineName: machineName(),
    connected: host?.connected ?? false,
    cliAvailable: host?.cliAvailable ?? false,
    cliVersion: host?.cliVersion ?? null,
    inventoryState: enabled ? (host?.inventoryState ?? "loading") : "off",
    inventory: enabled ? (host?.inventory ?? null) : null,
    projectPaths: enabled ? [...projectPaths] : [],
    sessions: host?.sessions ?? [],
  }
}

// --- IPC ---

export interface SessionStartOptions {
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  isQuitting: () => boolean
  isAppContents: (contents: WebContents) => boolean
  logError: (message: string, error?: unknown) => void
  userDataDir: () => string
  /** The Ditto account this computer's host connection runs as. */
  activeUid: () => string | null
  /** Project folders chosen in Desktop. */
  projects: () => string[]
  loadHost: () => SessionStartHostConstructor
}

export interface SessionStartHandle {
  /** The runtime host, constructed on first use. */
  host(): SessionStartHostLike
  /** Window focus: refresh the inventory, throttled by the host. */
  noteFocus(): void
  /** The active account or the chosen project changed. */
  settingsChanged(): void
  /** Stops every session started here (account change, quit). */
  stopAll(): void
  shutdown(): void
}

type Reply = { ok: true; value: unknown } | { ok: false; code: string }

const invalid: Reply = { ok: false, code: "invalid-operation" }

function appWindow(
  isAppContents: (contents: WebContents) => boolean
): BrowserWindow | undefined {
  const focused = BrowserWindow.getFocusedWindow?.()
  if (focused && !focused.isDestroyed() && isAppContents(focused.webContents))
    return focused
  return BrowserWindow.getAllWindows().find(
    (window) => !window.isDestroyed() && isAppContents(window.webContents)
  )
}

export function registerSessionStart(
  options: SessionStartOptions
): SessionStartHandle {
  let settings: SessionStartSettings | undefined
  let settingsDir = ""
  let host: SessionStartHostLike | undefined
  let shutDown = false

  const getSettings = () => {
    const dir = options.userDataDir()
    if (!settings || settingsDir !== dir) {
      settings = new SessionStartSettings(dir)
      settingsDir = dir
    }
    return settings
  }

  const enabledFor = (uid: string | null) => {
    if (shutDown || options.isQuitting()) return false
    try {
      return getSettings().isEnabled(uid)
    } catch {
      return false
    }
  }

  const broadcast = () => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && options.isAppContents(window.webContents))
        window.webContents.send(SESSION_START_EVENT_CHANNEL, {
          type: "changed",
        })
    }
  }

  const mergedProjects = (uid: string | null): string[] => {
    const result: string[] = []
    const seen = new Set<string>()
    const push = (dir: string) => {
      if (!isProjectPath(dir) || seen.has(dir)) return
      seen.add(dir)
      result.push(dir)
    }
    try {
      for (const dir of options.projects()) push(dir)
    } catch {
      // Keep saved projects even if reading the workspace fails.
    }
    if (uid && enabledFor(uid)) {
      try {
        for (const dir of getSettings().projects(uid)) push(dir)
      } catch {
        // Ignore unreadable settings.
      }
    }
    return result
  }

  const getHost = () => {
    if (!host) {
      const Host = options.loadHost()
      host = new Host({
        // The connection runs as the active account; its opt-in decides.
        isEnabled: () => enabledFor(options.activeUid()),
        projects: () => mergedProjects(options.activeUid()),
        fleetGrant: () => getSettings().fleetGrant(options.activeUid()),
        permissionCap: () => {
          try {
            return getSettings().permissionMode(options.activeUid())
          } catch {
            return "default"
          }
        },
        stateFile: join(options.userDataDir(), SESSION_START_STATE_FILE),
        log: options.logError,
        onChange: broadcast,
      })
    }
    return host
  }

  const settingsChanged = () => {
    if (shutDown) return
    void getHost()
      .settingsChanged()
      .catch((error) =>
        options.logError("Could not refresh coding session settings", error)
      )
  }

  /** Only the account this computer runs as, and only once it opted in. */
  const mine = (uid: string) => enabledFor(uid) && uid === options.activeUid()

  // Another account never sees the host's sessions, projects or inventory.
  const status = (uid: string) => {
    if (!mine(uid)) return toSessionStartView(null, false)
    return {
      ...toSessionStartView(
        host ? host.status() : null,
        true,
        getSettings().permissionMode(uid),
        getSettings().projects(uid)
      ),
      fleetGrant: getSettings().fleetGrant(uid),
    }
  }

  const perform = async (method: unknown, args: unknown[]): Promise<Reply> => {
    switch (method) {
      case "status": {
        const [uid] = args
        if (!isAccountId(uid)) return invalid
        if (mine(uid)) getHost()
        return { ok: true, value: status(uid) }
      }
      case "set-enabled": {
        const [uid, enabled] = args
        if (!isAccountId(uid) || typeof enabled !== "boolean") return invalid
        // Only the account this computer is linked to may change its opt-in.
        if (uid !== options.activeUid())
          return { ok: false, code: "account-mismatch" }
        getSettings().setEnabled(uid, enabled)
        const sessionHost = getHost()
        // Turning it off stops what Ditto started here: once off, this
        // account can no longer see or stop those sessions from Settings.
        if (!enabled) sessionHost.stopAll()
        await sessionHost.settingsChanged()
        return { ok: true, value: status(uid) }
      }
      case "refresh": {
        const [uid] = args
        if (!isAccountId(uid)) return invalid
        if (mine(uid)) await getHost().refresh({ force: true })
        return { ok: true, value: status(uid) }
      }
      case "set-fleet-grant": {
        const [uid, raw] = args
        if (!isAccountId(uid)) return invalid
        if (!mine(uid)) return { ok: false, code: "account-mismatch" }
        const grant = parseGrant(raw)
        if (raw !== null && !grant) return invalid
        if (grant) {
          const matches = () =>
            getHost()
              .status()
              .inventory?.projects.some(
                (p) => p.git && p.path === grant.projectPath
              )
          if (!matches()) return invalid
          const answer = await dialog.showMessageBox({
            type: "warning",
            buttons: ["Cancel", "Allow workflow"],
            defaultId: 0,
            cancelId: 0,
            message:
              "Allow this organization workflow to start Codex on this computer?",
            detail: [
              "Organization " + grant.orgId,
              "Workflow " + grant.workflowId,
              "Project " + grant.projectPath,
              "Anyone who can edit this workflow could submit code tasks. Tasks run as you with your local CLIProxy subscription. Ditto receives capacity and remaining quota. Worktrees do not isolate your files.",
            ].join("\n\n"),
          })
          if (answer.response !== 1 || !mine(uid) || !matches())
            return { ok: false, code: "cancelled" }
        }
        getSettings().setFleetGrant(uid, grant)
        await getHost().settingsChanged()
        broadcast()
        return { ok: true, value: status(uid) }
      }
      case "set-permission-mode": {
        const [uid, mode] = args
        if (!isAccountId(uid) || !isPermissionMode(mode)) return invalid
        if (!mine(uid)) return { ok: false, code: "account-mismatch" }
        getSettings().setPermissionMode(uid, mode)
        broadcast()
        return { ok: true, value: status(uid) }
      }
      case "add-project": {
        const [uid] = args
        if (!isAccountId(uid) || args.length > 1) return invalid
        if (!mine(uid)) return { ok: false, code: "account-mismatch" }
        const window = appWindow(options.isAppContents)
        const dialogOptions = {
          title: "Add project folder",
          buttonLabel: "Add folder",
          properties: ["openDirectory" as const],
        }
        const selection = window
          ? await dialog.showOpenDialog(window, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions)
        const picked = selection.canceled
          ? null
          : (selection.filePaths[0] ?? null)
        if (!picked) return { ok: false, code: "cancelled" }
        if (!mine(uid)) return { ok: false, code: "account-mismatch" }
        if (!isProjectPath(picked)) return invalid
        try {
          getSettings().addProject(uid, picked)
        } catch (error) {
          if (error instanceof ProjectLimitError)
            return { ok: false, code: "limit-reached" }
          throw error
        }
        await getHost().settingsChanged()
        broadcast()
        return { ok: true, value: status(uid) }
      }
      case "remove-project": {
        const [uid, projectPath] = args
        if (!isAccountId(uid) || !isProjectPath(projectPath) || args.length > 2)
          return invalid
        if (!mine(uid)) return { ok: false, code: "account-mismatch" }
        const removed = getSettings().removeProject(uid, projectPath)
        if (removed) {
          await getHost().settingsChanged()
          broadcast()
        }
        return { ok: true, value: status(uid) }
      }
      case "stop": {
        const [uid, requestId] = args
        if (
          !isAccountId(uid) ||
          typeof requestId !== "string" ||
          !UUID.test(requestId)
        )
          return invalid
        if (!mine(uid)) return { ok: false, code: "account-mismatch" }
        return {
          ok: true,
          value: { stopped: host ? host.stop(requestId) : false },
        }
      }
    }
    return invalid
  }

  ipcMain.handle(
    SESSION_START_CHANNEL,
    async (event, method: unknown, ...args: unknown[]): Promise<Reply> => {
      if (shutDown || options.isQuitting() || !options.trustedSender(event))
        return { ok: false, code: "unauthorized" }
      try {
        return await perform(method, args)
      } catch (error) {
        options.logError("Coding session operation failed", error)
        return { ok: false, code: "session-start-failed" }
      }
    }
  )

  return {
    host: getHost,
    noteFocus() {
      if (shutDown || !host) return
      void host
        .noteFocus()
        .catch((error) =>
          options.logError("Could not refresh coding sessions", error)
        )
    },
    settingsChanged,
    stopAll() {
      host?.stopAll()
    },
    shutdown() {
      if (shutDown) return
      shutDown = true
      host?.close()
    },
  }
}
