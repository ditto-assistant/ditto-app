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

vi.mock("electron", () => ({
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
  CODING_JOB_OUTPUT_TAIL_CHARS,
  CODING_JOBS_CHANNEL,
  CODING_JOBS_EVENT_CHANNEL,
  CODING_JOBS_SETTINGS_FILE,
  type CodingJobDispatcherLike,
  type CodingJobMessage,
  type CodingJobSnapshot,
  type CodingJobsRelayLike,
  CodingJobsSettings,
  OutputThrottle,
  registerCodingJobs,
  toCodingJobsCapabilitiesView,
  toCodingJobView,
} from "./codingJobs"

const OWNER = "owner_uid"
const OTHER = "other_uid"

function snapshot(patch: Partial<CodingJobSnapshot> = {}): CodingJobSnapshot {
  return {
    id: "job-1",
    harness: "claude",
    status: "running",
    prompt: "Fix the failing test\nthen run the suite",
    workspace: "/Users/someone/code/project-a",
    origin: { workflowId: "wf-1" },
    inference: {
      mode: "auto",
      route: "cliproxy",
      model: "claude-sonnet-4-6",
      reason: "CLIProxy is serving 3 models.",
    },
    isolation: { branch: "ditto/job-1" },
    createdAt: "2026-12-11T10:00:00.000Z",
    startedAt: "2026-12-11T10:00:01.000Z",
    finishedAt: null,
    output: "hello",
    outputTruncated: false,
    tools: 2,
    errorCode: null,
    result: null,
    ...patch,
  }
}

function fakeDispatcher(jobs: CodingJobSnapshot[] = [snapshot()]) {
  const listeners = new Set<(message: CodingJobMessage) => void>()
  const dispatcher = {
    jobs,
    list: vi.fn(() => [...jobs]),
    get: vi.fn((id: string) => jobs.find((job) => job.id === id) ?? null),
    cancel: vi.fn((id: string) => jobs.some((job) => job.id === id)),
    capabilities: vi.fn(async () => ({
      harnesses: [
        {
          id: "claude",
          name: "Claude Code",
          installed: true,
          dispatchable: true,
          cliproxy: true,
          cliproxyModel: "claude-sonnet-4-6",
          binaryPath: "/usr/local/bin/claude",
          detail: "Installed on this Mac",
        },
      ],
      inference: {
        cliproxy: {
          state: "ready",
          available: true,
          baseUrl: "http://127.0.0.1:8317/v1",
          source: "/Users/someone/.config/cliproxy/config.toml",
          models: ["claude-sonnet-4-6", "claude-opus-4-1"],
          detail: "CLIProxy is serving 2 models.",
        },
      },
      workspaces: ["/Users/someone/code/project-a"],
      active: 1,
      queued: 0,
    })),
    on: vi.fn((listener: (message: CodingJobMessage) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    dispatchRelayAction: vi.fn(async () => ({})),
    emit: (message: CodingJobMessage) => {
      for (const listener of listeners) listener(message)
    },
    listeners,
  }
  return dispatcher
}

class FakeRelay implements CodingJobsRelayLike {
  static instances: FakeRelay[] = []
  uid = ""
  connected = false
  link = vi.fn(async (uid: string) => {
    this.uid = uid
    this.connected = true
    this.options.onChange({ leaseID: "lease", connected: true })
    return this.status()
  })
  stop = vi.fn(() => {
    const changed = this.connected
    this.uid = ""
    this.connected = false
    if (changed) this.options.onChange({ leaseID: "", connected: false })
    return this.status()
  })
  constructor(
    readonly options: {
      dispatcher: CodingJobDispatcherLike
      enabled: (uid: string) => boolean
      onChange: (status: { leaseID: string; connected: boolean }) => void
      allowLocal: boolean
    }
  ) {
    FakeRelay.instances.push(this)
  }
  status() {
    return { leaseID: this.connected ? "lease" : "", connected: this.connected }
  }
}

let dir = ""

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ditto-coding-jobs-"))
  ipcHandlers.clear()
  sent.length = 0
  FakeRelay.instances = []
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe("CodingJobsSettings", () => {
  it("is off by default and on only for the account that opted in", () => {
    const settings = new CodingJobsSettings(dir)
    expect(settings.isEnabled(OWNER)).toBe(false)
    settings.setEnabled(OWNER, true)
    expect(settings.isEnabled(OWNER)).toBe(true)
    expect(settings.isEnabled(OTHER)).toBe(false)
    expect(settings.isEnabled(null)).toBe(false)
    expect(settings.isEnabled("../bad uid")).toBe(false)

    const reopened = new CodingJobsSettings(dir)
    expect(reopened.isEnabled(OWNER)).toBe(true)
    reopened.setEnabled(OWNER, false)
    expect(new CodingJobsSettings(dir).isEnabled(OWNER)).toBe(false)
  })

  it("stores a one-way account hash, never the uid", () => {
    new CodingJobsSettings(dir).setEnabled(OWNER, true)
    const raw = readFileSync(join(dir, CODING_JOBS_SETTINGS_FILE), "utf8")
    expect(raw).not.toContain(OWNER)
    expect(JSON.parse(raw)).toEqual({
      v: 1,
      accounts: [expect.stringMatching(/^[a-f0-9]{32}$/)],
    })
  })

  it("reads unreadable or symlinked state as off and refuses to write through a symlink", () => {
    writeFileSync(join(dir, CODING_JOBS_SETTINGS_FILE), "{not json")
    expect(new CodingJobsSettings(dir).isEnabled(OWNER)).toBe(false)

    rmSync(join(dir, CODING_JOBS_SETTINGS_FILE))
    const target = join(dir, "elsewhere.json")
    const enabled = new CodingJobsSettings(dir)
    enabled.setEnabled(OWNER, true)
    const saved = readFileSync(join(dir, CODING_JOBS_SETTINGS_FILE), "utf8")
    writeFileSync(target, saved)
    rmSync(join(dir, CODING_JOBS_SETTINGS_FILE))
    symlinkSync(target, join(dir, CODING_JOBS_SETTINGS_FILE))
    const linked = new CodingJobsSettings(dir)
    expect(linked.isEnabled(OWNER)).toBe(false)
    expect(() => linked.setEnabled(OWNER, true)).toThrow(/Refusing/)
  })
})

describe("views", () => {
  it("keeps the last 4,000 output characters, project name and no patch", () => {
    const output = "a".repeat(10) + "b".repeat(CODING_JOB_OUTPUT_TAIL_CHARS)
    const view = toCodingJobView(
      snapshot({
        status: "succeeded",
        output,
        result: {
          branch: "ditto/job-1",
          commit: "abc",
          baseCommit: "def",
          stat: " a.ts | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)",
          files: [{ status: "M", path: "a.ts" }],
          patch: "diff --git a/a.ts b/a.ts",
          patchTruncated: false,
        },
      })
    )
    expect(view.output).toBe("b".repeat(CODING_JOB_OUTPUT_TAIL_CHARS))
    expect(view.outputTruncated).toBe(true)
    expect(view.workspaceName).toBe("project-a")
    expect(JSON.stringify(view)).not.toContain("/Users/someone")
    expect(view.title).toBe("Fix the failing test")
    expect(view.branch).toBe("ditto/job-1")
    expect(view.result).toEqual({
      branch: "ditto/job-1",
      commit: "abc",
      baseCommit: "def",
      stat: " a.ts | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)",
      files: [{ status: "M", path: "a.ts" }],
    })

    const full = toCodingJobView(
      snapshot({
        result: {
          branch: "ditto/job-1",
          stat: "",
          files: [],
          patch: "diff --git a/a.ts b/a.ts",
          patchTruncated: true,
        },
      }),
      { includePatch: true }
    )
    expect(full.result?.patch).toBe("diff --git a/a.ts b/a.ts")
    expect(full.result?.patchTruncated).toBe(true)
  })

  it("uses the isolation branch before a result and treats unknown status as failed", () => {
    const view = toCodingJobView(snapshot({ status: "exploded", output: "" }))
    expect(view.branch).toBe("ditto/job-1")
    expect(view.status).toBe("failed")
    expect(view.outputTruncated).toBe(false)
  })

  it("drops binary paths, folder paths and the proxy address from capabilities", async () => {
    const view = toCodingJobsCapabilitiesView(
      await fakeDispatcher().capabilities()
    )
    expect(view).toEqual({
      harnesses: [
        {
          id: "claude",
          name: "Claude Code",
          installed: true,
          ready: true,
          route: "cliproxy",
          detail: "Installed on this Mac",
        },
      ],
      cliproxy: {
        state: "ready",
        available: true,
        modelCount: 2,
        detail: "CLIProxy is serving 2 models.",
      },
      workspaces: [{ name: "project-a" }],
      active: 1,
      queued: 0,
    })
    const text = JSON.stringify(view)
    expect(text).not.toContain("/usr/local/bin")
    expect(text).not.toContain("127.0.0.1")
    expect(text).not.toContain("config.toml")
  })

  it("routes ready harnesses to their own sign-in without a usable proxy", () => {
    const view = toCodingJobsCapabilitiesView({
      harnesses: [
        {
          id: "claude",
          name: "Claude Code",
          installed: true,
          dispatchable: true,
          cliproxy: true,
        },
        { id: "codex", name: "Codex", installed: true, dispatchable: false },
      ],
      inference: { cliproxy: { state: "unreachable", available: false } },
    })
    expect(view.harnesses.map((harness) => harness.route)).toEqual([
      "subscription",
      null,
    ])
    expect(view.cliproxy.modelCount).toBe(0)
  })
})

describe("OutputThrottle", () => {
  it("pushes at most once per 500 ms per job", () => {
    vi.useFakeTimers()
    const flushed: string[] = []
    const throttle = new OutputThrottle((id) => flushed.push(id), 500)
    throttle.push("a")
    throttle.push("a")
    throttle.push("a")
    throttle.push("b")
    expect(flushed).toEqual(["a", "b"])
    vi.advanceTimersByTime(499)
    expect(flushed).toEqual(["a", "b"])
    throttle.push("a")
    vi.advanceTimersByTime(1)
    expect(flushed).toEqual(["a", "b", "a"])
    vi.advanceTimersByTime(1000)
    expect(flushed).toEqual(["a", "b", "a"])

    throttle.push("a")
    throttle.push("a")
    throttle.clear("a")
    vi.advanceTimersByTime(1000)
    expect(flushed).toEqual(["a", "b", "a", "a"])
  })
})

describe("registerCodingJobs", () => {
  function setup({ trusted = true } = {}) {
    let quitting = false
    let runtime: { jobs: ReturnType<typeof fakeDispatcher> } | undefined
    const dispatcher = fakeDispatcher()
    const getRuntime = vi.fn(() => {
      runtime ??= { jobs: dispatcher }
      return runtime
    })
    const loadRelay = vi.fn(() => FakeRelay)
    const logError = vi.fn()
    const handle = registerCodingJobs({
      trustedSender: () => trusted,
      isQuitting: () => quitting,
      isAppContents: (contents) =>
        (contents as unknown as { app: boolean }).app,
      logError,
      userDataDir: () => dir,
      getRuntime,
      peekRuntime: () => runtime,
      loadRelay,
      allowLocal: false,
    })
    const call = (method: string, ...args: unknown[]) =>
      ipcHandlers.get(CODING_JOBS_CHANNEL)!({}, method, ...args) as Promise<{
        ok: boolean
        value?: never
        code?: string
      }>
    const events = () =>
      sent
        .filter((entry) => entry.channel === CODING_JOBS_EVENT_CHANNEL)
        .map((entry) => entry.payload as { type: string })
    return {
      handle,
      call,
      events,
      dispatcher,
      getRuntime,
      loadRelay,
      logError,
      quit: () => {
        quitting = true
      },
    }
  }

  it("refuses untrusted senders and calls while quitting", async () => {
    expect(await setup({ trusted: false }).call("status", OWNER)).toEqual({
      ok: false,
      code: "unauthorized",
    })
    const { call, quit } = setup()
    quit()
    expect(await call("status", OWNER)).toEqual({
      ok: false,
      code: "unauthorized",
    })
  })

  it("links nothing and constructs nothing while the opt-in is off", async () => {
    const { call, getRuntime, loadRelay } = setup()
    expect(
      await call("link", OWNER, "header.body.sig", "https://api.heyditto.ai")
    ).toEqual({
      ok: true,
      value: { enabled: false, connected: false },
    })
    expect(getRuntime).not.toHaveBeenCalled()
    expect(loadRelay).not.toHaveBeenCalled()
    expect(await call("cancel", "job-1")).toEqual({
      ok: true,
      value: { cancelled: false },
    })
    expect(getRuntime).not.toHaveBeenCalled()
  })

  it("persists the opt-in, links the relay to LocalRuntime.jobs, and stops it when turned off", async () => {
    const { call, events, dispatcher } = setup()
    expect(await call("set-enabled", OWNER, true)).toEqual({
      ok: true,
      value: { enabled: true, connected: false },
    })
    expect(events()).toContainEqual({ type: "settings" })
    expect(new CodingJobsSettings(dir).isEnabled(OWNER)).toBe(true)

    expect(
      await call("link", OWNER, "header.body.sig", "https://api.heyditto.ai")
    ).toEqual({
      ok: true,
      value: { enabled: true, connected: true },
    })
    const [relay] = FakeRelay.instances
    expect(relay.options.dispatcher).toBe(dispatcher)
    expect(relay.options.allowLocal).toBe(false)
    expect(relay.options.enabled(OWNER)).toBe(true)
    expect(relay.options.enabled(OTHER)).toBe(false)
    expect(relay.link).toHaveBeenCalledWith(
      OWNER,
      "header.body.sig",
      "https://api.heyditto.ai"
    )
    expect(events()).toContainEqual({ type: "relay", connected: true })

    // Another account's opt-out leaves this link alone.
    await call("set-enabled", OTHER, false)
    expect(relay.stop).not.toHaveBeenCalled()

    expect(await call("set-enabled", OWNER, false)).toEqual({
      ok: true,
      value: { enabled: false, connected: false },
    })
    expect(relay.stop).toHaveBeenCalledWith({ clearSeen: true })
    expect(relay.options.enabled(OWNER)).toBe(false)
    expect(events()).toContainEqual({ type: "relay", connected: false })
  })

  it("reports a failed link without the token", async () => {
    const { call, logError } = setup()
    await call("set-enabled", OWNER, true)
    await call("link", OWNER, "header.body.sig", "https://api.heyditto.ai")
    FakeRelay.instances[0].link.mockRejectedValueOnce(
      new Error("Ditto coding jobs relay is disconnected.")
    )
    expect(
      await call("link", OWNER, "header.body.sig2", "https://api.heyditto.ai")
    ).toEqual({
      ok: false,
      code: "link-failed",
    })
    expect(JSON.stringify(logError.mock.calls)).not.toContain("header.body")
  })

  it("unlinks only the named account", async () => {
    const { call } = setup()
    await call("set-enabled", OWNER, true)
    await call("link", OWNER, "header.body.sig", "https://api.heyditto.ai")
    const [relay] = FakeRelay.instances
    await call("unlink", OTHER)
    expect(relay.stop).not.toHaveBeenCalled()
    expect(await call("unlink", OWNER)).toEqual({
      ok: true,
      value: { connected: false },
    })
    expect(relay.stop).toHaveBeenCalledWith({ clearSeen: true })
  })

  it("returns status with local views, and the patch only for one job", async () => {
    const { call, dispatcher } = setup()
    dispatcher.jobs.push(
      snapshot({
        id: "job-2",
        status: "succeeded",
        createdAt: "2026-12-11T11:00:00.000Z",
        result: { branch: "ditto/job-2", stat: "", files: [], patch: "diff" },
      })
    )
    const status = await call("status", OWNER)
    expect(status.ok).toBe(true)
    const value = status.value as unknown as {
      enabled: boolean
      connected: boolean
      capabilities: { workspaces: { name: string }[] }
      jobs: { id: string; result: { patch?: string } | null }[]
    }
    expect(value.enabled).toBe(false)
    expect(value.connected).toBe(false)
    expect(value.capabilities.workspaces).toEqual([{ name: "project-a" }])
    expect(value.jobs.map((job) => job.id)).toEqual(["job-2", "job-1"])
    expect(value.jobs[0].result).not.toHaveProperty("patch")

    const job = await call("job", "job-2")
    expect(
      (job.value as unknown as { result: { patch: string } }).result.patch
    ).toBe("diff")
    expect(await call("job", "missing")).toEqual({ ok: true, value: null })
    expect(await call("cancel", "job-1")).toEqual({
      ok: true,
      value: { cancelled: true },
    })
    expect(dispatcher.cancel).toHaveBeenCalledWith("job-1")
  })

  it("keeps status usable when capability detection fails", async () => {
    const { call, dispatcher, logError } = setup()
    dispatcher.capabilities.mockRejectedValueOnce(new Error("probe failed"))
    const status = await call("status", OWNER)
    expect(
      (status.value as unknown as { capabilities: unknown }).capabilities
    ).toBeNull()
    expect(logError).toHaveBeenCalled()
  })

  it("rejects malformed arguments", async () => {
    const { call } = setup()
    expect(await call("set-enabled", OWNER, "yes")).toEqual({
      ok: false,
      code: "invalid-operation",
    })
    expect(await call("set-enabled", "../x", true)).toEqual({
      ok: false,
      code: "invalid-operation",
    })
    expect(await call("link", OWNER, "", "https://api.heyditto.ai")).toEqual({
      ok: false,
      code: "invalid-operation",
    })
    expect(await call("cancel", 7)).toEqual({
      ok: false,
      code: "invalid-operation",
    })
    expect(await call("delete-everything")).toEqual({
      ok: false,
      code: "invalid-operation",
    })
  })

  it("pushes job events and throttles output per job", async () => {
    vi.useFakeTimers()
    const { call, events, dispatcher } = setup()
    await call("status", OWNER)
    sent.length = 0

    dispatcher.emit({ type: "job", job: snapshot({ status: "queued" }) })
    expect(events()).toEqual([
      {
        type: "job",
        job: expect.objectContaining({ id: "job-1", status: "queued" }),
      },
    ])

    dispatcher.jobs[0].output = "first"
    dispatcher.emit({ type: "output", id: "job-1", delta: "first" })
    dispatcher.jobs[0].output = "first second"
    dispatcher.emit({ type: "output", id: "job-1", delta: " second" })
    dispatcher.jobs[0].output = "first second third"
    dispatcher.emit({ type: "output", id: "job-1", delta: " third" })
    const outputs = () => events().filter((event) => event.type === "output")
    expect(outputs()).toEqual([
      { type: "output", id: "job-1", output: "first", outputTruncated: false },
    ])
    vi.advanceTimersByTime(500)
    expect(outputs()).toEqual([
      { type: "output", id: "job-1", output: "first", outputTruncated: false },
      {
        type: "output",
        id: "job-1",
        output: "first second third",
        outputTruncated: false,
      },
    ])

    // A finished job cancels its pending output push.
    dispatcher.emit({ type: "output", id: "job-1", delta: "!" })
    dispatcher.emit({ type: "job", job: snapshot({ status: "succeeded" }) })
    vi.advanceTimersByTime(1000)
    expect(outputs()).toHaveLength(2)
  })

  it("shuts down: stops the relay, detaches and refuses further calls", async () => {
    const { call, handle, dispatcher } = setup()
    await call("set-enabled", OWNER, true)
    await call("link", OWNER, "header.body.sig", "https://api.heyditto.ai")
    const [relay] = FakeRelay.instances
    expect(dispatcher.listeners.size).toBe(1)

    handle.shutdown()
    expect(relay.stop).toHaveBeenCalledWith({ clearSeen: true })
    expect(relay.options.enabled(OWNER)).toBe(false)
    expect(dispatcher.listeners.size).toBe(0)
    expect(await call("status", OWNER)).toEqual({
      ok: false,
      code: "unauthorized",
    })
    handle.shutdown()
    expect(relay.stop).toHaveBeenCalledTimes(1)
  })

  it("unlinkAll drops the link for sign-out without forgetting the opt-in", async () => {
    const { call, handle } = setup()
    await call("set-enabled", OWNER, true)
    await call("link", OWNER, "header.body.sig", "https://api.heyditto.ai")
    handle.unlinkAll()
    expect(FakeRelay.instances[0].stop).toHaveBeenCalledWith({
      clearSeen: true,
    })
    expect(new CodingJobsSettings(dir).isEnabled(OWNER)).toBe(true)
  })
})
