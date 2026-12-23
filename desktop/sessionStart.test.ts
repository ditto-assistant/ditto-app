import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>()
const sent: { channel: string; payload: unknown }[] = []

const confirmFleet = vi.hoisted(() => vi.fn(async () => ({ response: 0 })))
const pickProjectDir = vi.hoisted(() =>
  vi.fn(async () => ({ canceled: true, filePaths: [] as string[] }))
)
vi.mock("electron", () => ({
  dialog: { showMessageBox: confirmFleet, showOpenDialog: pickProjectDir },
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: {
          app: true,
          send: (channel: string, payload: unknown) =>
            sent.push({ channel, payload }),
        },
      },
      {
        isDestroyed: () => false,
        webContents: {
          app: false,
          send: () => {
            throw new Error("sent to a non-app window")
          },
        },
      },
    ],
  },
  ipcMain: {
    handle: vi.fn(
      (channel: string, handler: (...args: unknown[]) => unknown) => {
        ipcHandlers.set(channel, handler)
      }
    ),
  },
}))

import {
  registerSessionStart,
  SESSION_START_CHANNEL,
  SESSION_START_EVENT_CHANNEL,
  SESSION_START_MAX_PROJECTS,
  SESSION_START_SETTINGS_FILE,
  SESSION_START_STATE_FILE,
  type SessionStartHostLike,
  type SessionStartHostStatus,
  SessionStartSettings,
} from "./sessionStart"

const OWNER = "owner_uid"
const OTHER = "other_uid"
const REQUEST = "11111111-1111-4111-8111-111111111111"

describe("SessionStartSettings", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "session-start-settings-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it("stores one local grant per account until session starts are disabled", () => {
    const grant = {
      orgId: REQUEST,
      workflowId: REQUEST,
      projectPath: join(dir, "app"),
    }
    const settings = new SessionStartSettings(dir)
    expect(() => settings.setFleetGrant(OWNER, grant)).toThrow()
    settings.setEnabled(OWNER, true)
    settings.setEnabled(OTHER, true)
    settings.setFleetGrant(OWNER, grant)
    expect(new SessionStartSettings(dir).fleetGrant(OWNER)).toEqual(grant)
    expect(settings.fleetGrant(OTHER)).toBeNull()
    settings.setEnabled(OWNER, false)
    settings.setEnabled(OWNER, true)
    expect(new SessionStartSettings(dir).fleetGrant(OWNER)).toBeNull()
  })

  it("is off by default and per account, stored as a one-way hash", () => {
    const settings = new SessionStartSettings(dir)
    expect(settings.isEnabled(OWNER)).toBe(false)
    settings.setEnabled(OWNER, true)
    expect(settings.isEnabled(OWNER)).toBe(true)
    expect(settings.isEnabled(OTHER)).toBe(false)
    const raw = readFileSync(join(dir, SESSION_START_SETTINGS_FILE), "utf8")
    expect(raw).not.toContain(OWNER)
    expect(new SessionStartSettings(dir).isEnabled(OWNER)).toBe(true)
    settings.setEnabled(OWNER, false)
    expect(new SessionStartSettings(dir).isEnabled(OWNER)).toBe(false)
  })

  it("reads corrupt or symlinked state as off and refuses to write through a symlink", () => {
    writeFileSync(join(dir, SESSION_START_SETTINGS_FILE), "{not json")
    expect(new SessionStartSettings(dir).isEnabled(OWNER)).toBe(false)
    rmSync(join(dir, SESSION_START_SETTINGS_FILE))
    const target = join(dir, "elsewhere.json")
    writeFileSync(target, JSON.stringify({ v: 1, accounts: [] }))
    symlinkSync(target, join(dir, SESSION_START_SETTINGS_FILE))
    const settings = new SessionStartSettings(dir)
    expect(settings.isEnabled(OWNER)).toBe(false)
    expect(() => settings.setEnabled(OWNER, true)).toThrow(/non-file/)
    expect(() => settings.addProject(OWNER, join(dir, "repo"))).toThrow(
      /non-file/
    )
  })

  it("persists approved project folders per account under a one-way hash", () => {
    const repoA = join(dir, "repo-a")
    const repoB = join(dir, "repo-b")
    const repoOther = join(dir, "repo-other")
    const settings = new SessionStartSettings(dir)

    settings.setEnabled(OWNER, true)
    settings.addProject(OWNER, repoA)
    settings.addProject(OWNER, repoB)
    // Duplicate preserves existing order without duplicating.
    settings.addProject(OWNER, repoA)
    settings.addProject(OTHER, repoOther)

    const raw = readFileSync(join(dir, SESSION_START_SETTINGS_FILE), "utf8")
    expect(raw).not.toContain(OWNER)
    expect(raw).not.toContain(OTHER)

    const reloaded = new SessionStartSettings(dir)
    expect(reloaded.projects(OWNER)).toEqual([repoA, repoB])
    expect(reloaded.projects(OTHER)).toEqual([repoOther])

    // Toggling session starts off and back on preserves saved project folders.
    reloaded.setEnabled(OWNER, false)
    reloaded.setEnabled(OWNER, true)
    expect(new SessionStartSettings(dir).projects(OWNER)).toEqual([
      repoA,
      repoB,
    ])

    expect(reloaded.removeProject(OWNER, repoA)).toBe(true)
    expect(reloaded.removeProject(OWNER, repoA)).toBe(false)
    expect(new SessionStartSettings(dir).projects(OWNER)).toEqual([repoB])
  })

  it("validates project paths and enforces the per-account cap", () => {
    const settings = new SessionStartSettings(dir)
    expect(() => settings.addProject(OWNER, "")).toThrow(/Invalid project path/)
    expect(() => settings.addProject(OWNER, "relative/path")).toThrow(
      /Invalid project path/
    )
    expect(() =>
      settings.addProject(OWNER, `${join(dir, "bad")}\nnext`)
    ).toThrow(/Invalid project path/)
    expect(() =>
      settings.addProject(OWNER, `${join(dir, "bad")}\rnext`)
    ).toThrow(/Invalid project path/)
    expect(() =>
      settings.addProject(OWNER, `${join(dir, "bad")}\0next`)
    ).toThrow(/Invalid project path/)

    for (let i = 0; i < SESSION_START_MAX_PROJECTS; i++) {
      settings.addProject(OWNER, join(dir, `repo-${i}`))
    }
    expect(settings.projects(OWNER)).toHaveLength(SESSION_START_MAX_PROJECTS)
    // Re-adding an existing project at the cap succeeds without growing.
    settings.addProject(OWNER, join(dir, "repo-0"))
    expect(settings.projects(OWNER)).toHaveLength(SESSION_START_MAX_PROJECTS)
    // Adding one beyond the cap fails.
    expect(() =>
      settings.addProject(OWNER, join(dir, "repo-overflow"))
    ).toThrow(/At most/)

    // Invalid or excessive persisted entries on disk are sanitized on load.
    const persisted = JSON.parse(
      readFileSync(join(dir, SESSION_START_SETTINGS_FILE), "utf8")
    ) as { v: 1; accounts: string[]; projects: Record<string, string[]> }
    const [hash] = Object.keys(persisted.projects)
    persisted.projects[hash] = [
      "relative/bad",
      `${join(dir, "bad")}\nline`,
      ...Array.from({ length: SESSION_START_MAX_PROJECTS + 5 }, (_, i) =>
        join(dir, `disk-${i}`)
      ),
    ]
    writeFileSync(
      join(dir, SESSION_START_SETTINGS_FILE),
      JSON.stringify(persisted)
    )
    const sanitized = new SessionStartSettings(dir).projects(OWNER)
    expect(sanitized).toHaveLength(SESSION_START_MAX_PROJECTS)
    expect(sanitized[0]).toBe(join(dir, "disk-0"))
  })

  it("drops inactive project entries when all 64 active account slots are occupied", () => {
    const activeHashes = Array.from({ length: 64 }, (_, i) =>
      i.toString(16).padStart(32, "0")
    )
    const inactiveHash = "f".repeat(32)
    const projects: Record<string, string[]> = Object.fromEntries([
      ...activeHashes.map((hash, i) => [hash, [join(dir, `active-${i}`)]]),
      [inactiveHash, [join(dir, "inactive-repo")]],
    ])
    writeFileSync(
      join(dir, SESSION_START_SETTINGS_FILE),
      JSON.stringify({ v: 1, accounts: activeHashes, projects })
    )

    const settings = new SessionStartSettings(dir)
    // Trigger a write to observe the persisted pruned projects map.
    settings.setEnabled(OWNER, false)
    const saved = JSON.parse(
      readFileSync(join(dir, SESSION_START_SETTINGS_FILE), "utf8")
    ) as { projects: Record<string, string[]> }
    expect(Object.keys(saved.projects)).toHaveLength(64)
    expect(saved.projects[inactiveHash]).toBeUndefined()
  })
})

describe("registerSessionStart", () => {
  let dir: string
  let activeUid: string | null
  let quitting: boolean
  let hostStatus: SessionStartHostStatus
  let host: SessionStartHostLike & {
    options: {
      isEnabled(): boolean
      onChange(): void
      projects(): string[]
      permissionCap(): string
      stateFile: string
    }
  }
  let handle: ReturnType<typeof registerSessionStart>

  const trusted = { trusted: true }
  const call = (method: string, ...args: unknown[]) =>
    ipcHandlers.get(SESSION_START_CHANNEL)!(
      trusted,
      method,
      ...args
    ) as Promise<{
      ok: boolean
      value?: unknown
      code?: string
    }>

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "session-start-ipc-"))
    activeUid = OWNER
    quitting = false
    sent.length = 0
    pickProjectDir.mockReset()
    pickProjectDir.mockResolvedValue({ canceled: true, filePaths: [] })
    hostStatus = {
      enabled: false,
      cliAvailable: true,
      cliVersion: "3.38.0",
      inventoryState: "off",
      inventory: null,
      connected: true,
      sessions: [
        {
          requestId: REQUEST,
          sessionId: "session-1",
          harness: "claude-code",
          harnessName: "Claude Code",
          project: "app",
          model: null,
          inference: "router",
          permissionMode: "default",
          title: "Private title",
          status: "running",
          startedAt: "2026-12-11T15:00:00.000Z",
          endedAt: null,
          stoppable: true,
        },
      ],
    }
    class FakeHost {
      options: typeof host.options
      constructor(options: typeof host.options) {
        this.options = options
        // oxlint-disable-next-line typescript/no-this-alias -- the test reads the constructed host.
        host = this as unknown as typeof host
      }
      status = vi.fn(() => ({
        ...hostStatus,
        enabled: this.options.isEnabled(),
      }))
      refresh = vi.fn(async () => {})
      noteFocus = vi.fn(async () => {})
      settingsChanged = vi.fn(async () => {})
      stop = vi.fn((requestId: string) => requestId === REQUEST)
      stopAll = vi.fn()
      close = vi.fn()
    }
    handle = registerSessionStart({
      trustedSender: (event) => (event as unknown) === trusted,
      isQuitting: () => quitting,
      isAppContents: (contents) =>
        (contents as unknown as { app: boolean }).app,
      logError: () => {},
      userDataDir: () => dir,
      activeUid: () => activeUid,
      projects: () => ["/Users/me/code/app"],
      loadHost: () => FakeHost as never,
    })
  })
  it("requires the active account, Git folder and local approval before sharing", async () => {
    const grant = {
      orgId: REQUEST,
      workflowId: REQUEST,
      projectPath: "/Users/me/code/app",
    }
    await call("set-enabled", OWNER, true)
    expect((await call("set-fleet-grant", OTHER, grant)).ok).toBe(false)
    expect((await call("set-fleet-grant", OWNER, grant)).ok).toBe(false)
    hostStatus.inventory = {
      projects: [{ path: grant.projectPath, name: "app", git: true }],
    } as SessionStartHostStatus["inventory"]
    expect((await call("set-fleet-grant", OWNER, grant)).code).toBe("cancelled")
    confirmFleet.mockResolvedValueOnce({ response: 1 })
    expect((await call("set-fleet-grant", OWNER, grant)).value).toMatchObject({
      fleetGrant: grant,
    })
    expect((await call("set-fleet-grant", OWNER, null)).value).toMatchObject({
      fleetGrant: null,
    })
  })

  afterEach(() => {
    handle.shutdown()
    rmSync(dir, { recursive: true, force: true })
  })

  it("rejects untrusted senders and malformed calls", async () => {
    const handler = ipcHandlers.get(SESSION_START_CHANNEL)!
    expect(await handler({}, "status", OWNER)).toEqual({
      ok: false,
      code: "unauthorized",
    })
    expect(await call("status", 42)).toEqual({
      ok: false,
      code: "invalid-operation",
    })
    expect(await call("stop", OWNER, "not-a-uuid")).toEqual({
      ok: false,
      code: "invalid-operation",
    })
    expect(await call("launch", OWNER)).toEqual({
      ok: false,
      code: "invalid-operation",
    })
  })

  it("turns the opt-in on for the linked account only and tells the host", async () => {
    let reply = await call("status", OWNER)
    expect(reply.ok).toBe(true)
    expect((reply.value as { enabled: boolean }).enabled).toBe(false)

    expect(await call("set-enabled", OTHER, true)).toEqual({
      ok: false,
      code: "account-mismatch",
    })

    reply = await call("set-enabled", OWNER, true)
    expect(reply.ok).toBe(true)
    expect(host.settingsChanged).toHaveBeenCalledTimes(1)
    expect(host.options.isEnabled()).toBe(true)
    expect((reply.value as { enabled: boolean }).enabled).toBe(true)
    expect(host.options.projects()).toEqual(["/Users/me/code/app"])

    // Another active account does not inherit the answer.
    activeUid = OTHER
    expect(host.options.isEnabled()).toBe(false)
    reply = await call("status", OWNER)
    expect((reply.value as { enabled: boolean }).enabled).toBe(false)

    // Quitting turns it off before anything else runs.
    activeUid = OWNER
    quitting = true
    expect(host.options.isEnabled()).toBe(false)
  })

  it("stops sessions and pushes changes only to app windows", async () => {
    await call("set-enabled", OWNER, true)
    expect(await call("stop", OTHER, REQUEST)).toEqual({
      ok: false,
      code: "account-mismatch",
    })
    expect(await call("stop", OWNER, REQUEST)).toEqual({
      ok: true,
      value: { stopped: true },
    })
    host.options.onChange()
    expect(sent).toEqual([
      { channel: SESSION_START_EVENT_CHANNEL, payload: { type: "changed" } },
    ])
    handle.stopAll()
    expect(host.stopAll).toHaveBeenCalledTimes(1)
    handle.noteFocus()
    expect(host.noteFocus).toHaveBeenCalledTimes(1)
    handle.shutdown()
    expect(host.close).toHaveBeenCalledTimes(1)
    expect(await call("status", OWNER)).toEqual({
      ok: false,
      code: "unauthorized",
    })
  })
  it("shows the host's sessions only to the active, opted-in account", async () => {
    await call("set-enabled", OWNER, true)
    let reply = await call("status", OWNER)
    expect(
      (reply.value as { sessions: unknown[] }).sessions.map(
        (session) => (session as { title: string }).title
      )
    ).toEqual(["Private title"])

    activeUid = OTHER
    reply = await call("status", OWNER)
    expect(reply.value).toMatchObject({
      enabled: false,
      sessions: [],
      inventory: null,
    })
    reply = await call("status", OTHER)
    expect(reply.value).toMatchObject({ enabled: false, sessions: [] })
  })

  it("lets the linked account raise or lower the permission cap it allows", async () => {
    expect(await call("set-permission-mode", OWNER, "bypass")).toEqual({
      ok: false,
      code: "account-mismatch",
    })
    await call("set-enabled", OWNER, true)
    expect(host.options.permissionCap()).toBe("default")
    expect(host.options.stateFile).toBe(join(dir, SESSION_START_STATE_FILE))
    expect(await call("set-permission-mode", OWNER, "everything")).toEqual({
      ok: false,
      code: "invalid-operation",
    })
    const reply = await call("set-permission-mode", OWNER, "acceptEdits")
    expect(reply.value).toMatchObject({ permissionMode: "acceptEdits" })
    expect(host.options.permissionCap()).toBe("acceptEdits")
    activeUid = OTHER
    expect(host.options.permissionCap()).toBe("default")
    activeUid = OWNER
    // Turning session starts off drops the raised cap.
    await call("set-enabled", OWNER, false)
    await call("set-enabled", OWNER, true)
    expect(host.options.permissionCap()).toBe("default")
  })
  it("stops sessions started here when the account turns session starts off", async () => {
    await call("set-enabled", OWNER, true)
    expect(host.stopAll).not.toHaveBeenCalled()
    await call("set-enabled", OWNER, false)
    expect(host.stopAll).toHaveBeenCalledTimes(1)
    expect(host.settingsChanged).toHaveBeenCalledTimes(2)
  })

  it("adds and removes per-account project folders via native picker and merges with workspace", async () => {
    expect(await call("add-project", OWNER)).toEqual({
      ok: false,
      code: "account-mismatch",
    })
    await call("set-enabled", OWNER, true)

    // Renderer cannot inject an arbitrary path argument.
    expect(await call("add-project", OWNER, "/etc")).toEqual({
      ok: false,
      code: "invalid-operation",
    })
    expect(pickProjectDir).not.toHaveBeenCalled()

    // Cancelling the native dialog changes nothing.
    expect(await call("add-project", OWNER)).toEqual({
      ok: false,
      code: "cancelled",
    })
    expect(host.settingsChanged).toHaveBeenCalledTimes(1)

    // Adding a duplicate of the active workspace persists it but deduplicates host projects.
    pickProjectDir.mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/Users/me/code/app"],
    })
    let reply = await call("add-project", OWNER)
    expect(reply.ok).toBe(true)
    expect(reply.value).toMatchObject({
      projectPaths: ["/Users/me/code/app"],
    })
    expect(host.options.projects()).toEqual(["/Users/me/code/app"])
    expect(host.settingsChanged).toHaveBeenCalledTimes(2)
    expect(sent).toContainEqual({
      channel: SESSION_START_EVENT_CHANNEL,
      payload: { type: "changed" },
    })

    // Adding another folder exposes both in order and notifies the host.
    pickProjectDir.mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/Users/me/code/backend"],
    })
    reply = await call("add-project", OWNER)
    expect(reply.ok).toBe(true)
    expect(reply.value).toMatchObject({
      projectPaths: ["/Users/me/code/app", "/Users/me/code/backend"],
    })
    expect(host.options.projects()).toEqual([
      "/Users/me/code/app",
      "/Users/me/code/backend",
    ])
    expect(host.settingsChanged).toHaveBeenCalledTimes(3)

    // Another account never inherits OWNER's saved folders.
    activeUid = OTHER
    await call("set-enabled", OTHER, true)
    expect(host.options.projects()).toEqual(["/Users/me/code/app"])
    expect((await call("status", OTHER)).value).toMatchObject({
      projectPaths: [],
    })
    expect(
      await call("remove-project", OWNER, "/Users/me/code/backend")
    ).toEqual({
      ok: false,
      code: "account-mismatch",
    })

    // Switching back and removing a saved folder updates host projects and notifies.
    activeUid = OWNER
    expect(await call("remove-project", OWNER, "relative/path")).toEqual({
      ok: false,
      code: "invalid-operation",
    })
    sent.length = 0
    reply = await call("remove-project", OWNER, "/Users/me/code/backend")
    expect(reply.ok).toBe(true)
    expect(reply.value).toMatchObject({
      projectPaths: ["/Users/me/code/app"],
    })
    expect(host.options.projects()).toEqual(["/Users/me/code/app"])
    expect(sent).toContainEqual({
      channel: SESSION_START_EVENT_CHANNEL,
      payload: { type: "changed" },
    })
  })

  it("refuses add-project if the active account changes while the picker is open or cap is reached", async () => {
    await call("set-enabled", OWNER, true)
    pickProjectDir.mockImplementationOnce(async () => {
      activeUid = OTHER
      return { canceled: false, filePaths: ["/Users/me/code/sneaky"] }
    })
    expect(await call("add-project", OWNER)).toEqual({
      ok: false,
      code: "account-mismatch",
    })

    activeUid = OWNER
    for (let i = 0; i < SESSION_START_MAX_PROJECTS; i++) {
      pickProjectDir.mockResolvedValueOnce({
        canceled: false,
        filePaths: [`/Users/me/code/repo-${i}`],
      })
      expect((await call("add-project", OWNER)).ok).toBe(true)
    }
    pickProjectDir.mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/Users/me/code/repo-overflow"],
    })
    expect(await call("add-project", OWNER)).toEqual({
      ok: false,
      code: "limit-reached",
    })
  })
})
