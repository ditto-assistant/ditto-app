import { describe, expect, it, vi } from "vitest"
import type { HostSessionStartRequest, SessionHost } from "@/api/sessionControl"
import {
  blockedMachines,
  byosDefaultRoute,
  byosMachineDefaults,
  chatLaunchableMachines,
  defaultRoute,
  harnessDisplayName,
  harnessSupportsChat,
  launchableMachines,
  launchCodingTasks,
  launchNeedsEndpoint,
  machineDefaults,
  machineNeedsEndpoint,
  orderedByosHarnesses,
  reconcileInferenceRoute,
  startFingerprint,
  startOutcomeIsDefinite,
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
    const noProject = host({
      id: "g",
      inventory: {
        harnesses: [
          { id: "codex", installed: true, startable: true, inference: [] },
        ],
        projects: [],
      },
    })
    const revoked = host({ id: "f", revoked: true })
    const hosts = [
      ready,
      offline,
      disabled,
      noHarness,
      noProject,
      revoked,
      ready2,
    ]
    expect(launchableMachines(hosts).map((h) => h.id)).toEqual(["b", "a"])
    expect(blockedMachines(hosts).map((b) => [b.host.id, b.reason])).toEqual([
      ["c", "offline"],
      ["d", "not_enabled"],
      ["e", "no_harness"],
      ["g", "no_project"],
    ])
  })
})

describe("machineDefaults", () => {
  it("picks the first project, first startable harness and its route", () => {
    expect(machineDefaults(host({}))).toEqual({
      project: "heyditto-stack",
      harness: "claude-code",
      inference: "",
    })
  })
})

describe("defaultRoute", () => {
  const withRoutes = (inference: string[], defaultInference?: string) =>
    host({
      inventory: {
        harnesses: [
          { id: "claude-code", installed: true, startable: true, inference },
        ],
        projects: ["p"],
        defaultInference,
      },
    })
  it("prefers Ditto Router, whose transcript the app can show", () => {
    expect(defaultRoute(withRoutes(["native", "router"]), "claude-code")).toBe(
      "router"
    )
  })
  it("falls back to the machine default, then the first route", () => {
    expect(
      defaultRoute(
        withRoutes(["native", "cliproxy"], "cliproxy"),
        "claude-code"
      )
    ).toBe("cliproxy")
    expect(defaultRoute(withRoutes(["native"]), "claude-code")).toBe("native")
    expect(defaultRoute(withRoutes([]), "claude-code")).toBe("")
  })
})

describe("reconcileInferenceRoute", () => {
  const withRoutes = (inference: string[], defaultInference?: string) =>
    host({
      inventory: {
        harnesses: [
          { id: "claude-code", installed: true, startable: true, inference },
        ],
        projects: ["p"],
        defaultInference,
      },
    })
  it("keeps a cached route while the host still offers it", () => {
    expect(
      reconcileInferenceRoute(
        withRoutes(["native", "router"]),
        "claude-code",
        "native"
      )
    ).toBe("native")
  })
  it("falls back when the host removes a cached route, or clears when none remain", () => {
    expect(
      reconcileInferenceRoute(withRoutes(["router"]), "claude-code", "cliproxy")
    ).toBe("router")
    expect(
      reconcileInferenceRoute(withRoutes([]), "claude-code", "router")
    ).toBe("")
  })
  it("keeps the original route while a start with it has a pending idempotency key", () => {
    expect(
      reconcileInferenceRoute(
        withRoutes(["native"]),
        "claude-code",
        "router",
        true
      )
    ).toBe("router")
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
  it("names branches the T3 way under ditto/, unique per start", () => {
    const id = "3f2a9c1e-0000-4000-8000-000000000000"
    expect(
      worktreeBranchFor("Fix the flaky Café test in CI please now", id)
    ).toBe("ditto/fix-the-flaky-cafe-test-in-3f2a9c")
    expect(worktreeBranchFor("   ", id)).toBe("ditto/update-3f2a9c")
    expect(worktreeBranchFor("same prompt", id)).not.toBe(
      worktreeBranchFor("same prompt", "aaaaaaaa-0000-4000-8000-000000000000")
    )
    expect(worktreeBranchFor("x ".repeat(80), id).endsWith("-3f2a9c")).toBe(
      true
    )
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
      { startHost, startCloud, requestIdFor: () => `req-${++n}` }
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
      worktree: "ditto/add-a-dark-mode-toggle-e1",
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
          inference: "native",
        },
        { kind: "cloud" },
      ],
      "go",
      { worktree: false },
      {
        startHost,
        startCloud: async () => ({ reason: "Open Code to start a task." }),
        requestIdFor: () => "r",
      }
    )
    expect(startHost.mock.calls[0]![1]).not.toHaveProperty("worktree")
    expect(startHost.mock.calls[0]![1]).toMatchObject({
      endpoint: "local-subscriptions",
      inference: "native",
    })
    expect(results[1]).toMatchObject({ status: "failed" })
  })
})

describe("start idempotency", () => {
  it("treats only refusals as definite", () => {
    const withCause = (cause: object) => new Error("x", { cause })
    expect(startOutcomeIsDefinite(withCause({ status: 409 }))).toBe(true)
    expect(startOutcomeIsDefinite(withCause({ status: 422 }))).toBe(true)
    // The host also reports launch_failed after its CLI may have started.
    expect(
      startOutcomeIsDefinite(withCause({ status: 502, code: "launch_failed" }))
    ).toBe(false)
    expect(startOutcomeIsDefinite(withCause({ status: 504 }))).toBe(false)
    expect(startOutcomeIsDefinite(withCause({ status: 408 }))).toBe(false)
    expect(startOutcomeIsDefinite(new TypeError("Failed to fetch"))).toBe(false)
  })

  it("keeps one key per target, prompt and options", () => {
    const target = {
      kind: "machine" as const,
      hostId: "a",
      name: "mini",
      project: "p",
      harness: "codex",
    }
    const fp = startFingerprint(target, " go ", true)
    expect(startFingerprint(target, "go", true)).toBe(fp)
    expect(startFingerprint(target, "go", false)).not.toBe(fp)
    expect(startFingerprint({ ...target, project: "q" }, "go", true)).not.toBe(
      fp
    )
  })

  it("sends the same key and branch when a start is retried", async () => {
    const seen: HostSessionStartRequest[] = []
    const startHost = vi.fn(
      async (hostId: string, request: HostSessionStartRequest) => {
        seen.push(request)
        if (seen.length === 1) throw new Error("x", { cause: { status: 504 } })
        return { threadId: "t", sessionId: "s", hostId }
      }
    )
    const keys = new Map<string, string>()
    const target = {
      kind: "machine" as const,
      hostId: "a",
      name: "mini",
      project: "p",
      harness: "codex",
    }
    const deps = {
      startHost,
      startCloud: async () => ({ jobId: "j" }),
      requestIdFor: (t: typeof target) => {
        const fp = startFingerprint(t, "go", true)
        const key = keys.get(fp) ?? `key-${keys.size + 1}abcdef`
        keys.set(fp, key)
        return key
      },
    }
    const first = await launchCodingTasks(
      [target],
      "go",
      { worktree: true },
      deps
    )
    expect(first[0]!.status).toBe("failed")
    expect(startOutcomeIsDefinite((first[0] as { error: unknown }).error)).toBe(
      false
    )
    await launchCodingTasks([target], "go", { worktree: true }, deps)
    expect(seen[1]!.requestId).toBe(seen[0]!.requestId)
    expect(seen[1]!.worktree).toBe(seen[0]!.worktree)
  })
})

describe("BYOS chat launcher helpers", () => {
  it("allows online machines with zero projects to launch chat sessions", () => {
    const zeroProjects = host({
      id: "desk",
      name: "Mac Studio",
      inventory: {
        harnesses: [
          {
            id: "gemini",
            installed: true,
            startable: true,
            signedIn: true,
            inference: ["native"],
          },
        ],
        projects: [],
      },
    })
    const offline = host({ id: "off", online: false })
    expect(launchableMachines([zeroProjects, offline])).toEqual([])
    expect(
      chatLaunchableMachines([zeroProjects, offline]).map((h) => h.id)
    ).toEqual(["desk"])
    expect(harnessDisplayName("gemini")).toBe("Gemini")
  })

  it("orders BYOS harnesses and defaults to native when signed in", () => {
    const desk = host({
      inventory: {
        harnesses: [
          {
            id: "codex",
            installed: true,
            startable: true,
            signedIn: false,
            inference: ["router", "native"],
          },
          {
            id: "gemini",
            installed: true,
            startable: true,
            signedIn: true,
            inference: ["router", "native"],
          },
          {
            id: "grok",
            installed: true,
            startable: true,
            signedIn: true,
            inference: ["native"],
          },
          {
            id: "claude-code",
            installed: true,
            startable: true,
            signedIn: false,
            inference: ["router", "native"],
          },
        ],
        projects: [],
        defaultInference: "router",
      },
    })
    expect(orderedByosHarnesses(desk)).toEqual([
      "claude-code",
      "gemini",
      "grok",
      "codex",
    ])
    expect(byosDefaultRoute(desk, "gemini")).toBe("native")
    expect(byosDefaultRoute(desk, "claude-code")).toBe("router")
    expect(byosMachineDefaults(desk)).toEqual({
      harness: "gemini",
      inference: "native",
      sessionMode: "chat",
      project: "__ditto_chat__",
    })
  })

  it("prefers cliproxy by default when local CLIProxy is available", () => {
    const desk = host({
      inventory: {
        cliproxy: { available: true, models: ["claude-sonnet-4-5"] },
        harnesses: [
          {
            id: "claude-code",
            installed: true,
            startable: true,
            signedIn: false,
            inference: ["cliproxy", "native", "router"],
          },
          {
            id: "gemini",
            installed: true,
            startable: true,
            signedIn: true,
            inference: ["native"],
          },
        ],
        projects: [],
        defaultInference: "native",
      },
    })
    expect(byosDefaultRoute(desk, "claude-code")).toBe("cliproxy")
    expect(byosDefaultRoute(desk, "gemini")).toBe("native")
    expect(byosMachineDefaults(desk)).toEqual({
      harness: "claude-code",
      inference: "cliproxy",
      sessionMode: "chat",
      project: "__ditto_chat__",
    })
  })
})

describe("T3 Code", () => {
  const t3 = {
    id: "t3code",
    installed: true,
    startable: true,
    signedIn: null,
    inference: ["native"],
  }

  it("runs in a project, on its own route, with no Ditto endpoint", () => {
    const mac = host({
      inventory: { harnesses: [t3], projects: ["app"] },
    })
    expect(byosMachineDefaults(mac)).toEqual({
      harness: "t3code",
      inference: "native",
      sessionMode: "coding",
      project: "app",
    })
    expect(harnessDisplayName("t3code")).toBe("T3 Code")
    expect(harnessSupportsChat("t3code")).toBe(false)
    expect(harnessSupportsChat("codex")).toBe(true)
    expect(launchNeedsEndpoint(mac, "t3code")).toBe(false)
    expect(launchNeedsEndpoint(mac, "codex")).toBe(true)
  })

  it("is not offered on a computer without projects", () => {
    const codex = { ...t3, id: "codex", signedIn: true }
    const only = host({ inventory: { harnesses: [t3], projects: [] } })
    expect(chatLaunchableMachines([only])).toEqual([])
    const both = host({ inventory: { harnesses: [t3, codex], projects: [] } })
    expect(orderedByosHarnesses(both)).toEqual(["codex"])
  })
})
