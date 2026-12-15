import { describe, expect, it, vi } from "vitest"
import type { HostSessionStartRequest, SessionHost } from "@/api/sessionControl"
import {
  blockedMachines,
  launchableMachines,
  launchCodingTasks,
  machineDefaults,
  machineNeedsEndpoint,
  taskTitleFor,
  worktreeBranchFor,
} from "./codingTaskLaunch"

function host(over: Partial<SessionHost>): SessionHost {
  return {
    id: over.id ?? "h1",
    name: over.name ?? "mac-mini",
    kind: "desktop",
    online: true,
    sessionStart: true,
    inventory: {
      harnesses: [
        { id: "codex", installed: true, startable: false, inference: [] },
        { id: "claude-code", installed: true, startable: true, inference: [] },
      ],
      projects: ["heyditto-stack", "ditto-app"],
    },
    ...over,
  }
}

describe("launchableMachines", () => {
  it("keeps online machines that accept starts and can run something", () => {
    const ready = host({ id: "a", name: "zeta" })
    const ready2 = host({ id: "b", name: "alpha" })
    const offline = host({ id: "c", online: false })
    const disabled = host({ id: "d", sessionStart: false })
    const noHarness = host({
      id: "e",
      inventory: { harnesses: [], projects: ["x"] },
    })
    const revoked = host({ id: "f", revoked: true })
    const hosts = [ready, offline, disabled, noHarness, revoked, ready2]
    expect(launchableMachines(hosts).map((h) => h.id)).toEqual(["b", "a"])
    expect(blockedMachines(hosts).map((b) => [b.host.id, b.reason])).toEqual([
      ["c", "offline"],
      ["d", "not_enabled"],
      ["e", "no_harness"],
    ])
  })
})

describe("machineDefaults", () => {
  it("picks the first project and first startable harness", () => {
    expect(machineDefaults(host({}))).toEqual({
      project: "heyditto-stack",
      harness: "claude-code",
    })
  })
})

describe("machineNeedsEndpoint", () => {
  it("is true until the machine reports a default endpoint", () => {
    expect(machineNeedsEndpoint(host({}))).toBe(true)
    expect(
      machineNeedsEndpoint(
        host({
          inventory: {
            harnesses: [],
            projects: [],
            router: { available: true, endpoint: "ditto-code" },
          },
        })
      )
    ).toBe(false)
  })
})

describe("worktreeBranchFor / taskTitleFor", () => {
  it("names branches the T3 way under ditto/", () => {
    expect(worktreeBranchFor("Fix the flaky Café test in CI please now")).toBe(
      "ditto/fix-the-flaky-cafe-test-in"
    )
    expect(worktreeBranchFor("   ")).toBe("ditto/update")
  })
  it("titles a task from its first line", () => {
    expect(taskTitleFor("Fix login\nmore detail")).toBe("Fix login")
    expect(taskTitleFor("x".repeat(100))).toHaveLength(80)
  })
})

describe("launchCodingTasks", () => {
  it("starts every target independently and reports each", async () => {
    let n = 0
    const startHost = vi.fn(async (hostId: string) => {
      if (hostId === "bad") throw new Error("offline")
      return { threadId: `t-${hostId}`, sessionId: "s", hostId }
    })
    const startCloud = vi.fn(async () => ({ jobId: "job-1" }))
    const results = await launchCodingTasks(
      [
        {
          kind: "machine",
          hostId: "a",
          name: "mini",
          project: "p",
          harness: "claude-code",
        },
        {
          kind: "machine",
          hostId: "bad",
          name: "old",
          project: "p",
          harness: "codex",
        },
        { kind: "cloud" },
      ],
      "  Add a dark mode toggle  ",
      { worktree: true },
      { startHost, startCloud, newRequestId: () => `req-${++n}` }
    )
    expect(results.map((r) => r.status)).toEqual([
      "started",
      "failed",
      "started",
    ])
    expect(results[0]).toMatchObject({ threadId: "t-a" })
    expect(results[2]).toMatchObject({ jobId: "job-1" })
    expect(startHost).toHaveBeenCalledWith("a", {
      harness: "claude-code",
      project: "p",
      prompt: "Add a dark mode toggle",
      title: "Add a dark mode toggle",
      requestId: "req-1",
      worktree: "ditto/add-a-dark-mode-toggle",
    })
    expect(startCloud).toHaveBeenCalledWith("Add a dark mode toggle")
  })

  it("omits the worktree and surfaces a cloud refusal", async () => {
    const startHost = vi.fn(
      async (hostId: string, _request: HostSessionStartRequest) => ({
        threadId: "t",
        sessionId: "s",
        hostId,
      })
    )
    const results = await launchCodingTasks(
      [
        {
          kind: "machine",
          hostId: "a",
          name: "mini",
          project: "p",
          harness: "codex",
          endpoint: "local-subscriptions",
        },
        { kind: "cloud" },
      ],
      "go",
      { worktree: false },
      {
        startHost,
        startCloud: async () => ({ reason: "Open Code to start a task." }),
        newRequestId: () => "r",
      }
    )
    expect(startHost.mock.calls[0]![1]).not.toHaveProperty("worktree")
    expect(startHost.mock.calls[0]![1]).toMatchObject({
      endpoint: "local-subscriptions",
    })
    expect(results[1]).toMatchObject({ status: "failed" })
  })
})
