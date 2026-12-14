import { beforeEach, describe, expect, it } from "vitest"
import type { AgentJob } from "@/api/agentJobs"
import type { GitHubStatus } from "@/api/github"
import { codeGateAllowsStart, codeGateState } from "./codeGate"
import {
  codeTaskNeedsAttention,
  codeTaskTitle,
  filterCodeTasks,
  groupCodeTasksByRepo,
  groupWorkflowTasks,
  latestRunPerTask,
  loadCodeTaskPrefs,
  moveRepoInOrder,
  NO_REPO_KEY,
  parseCodeTaskPrefs,
  persistCodeTaskPrefs,
  repoRefFromUrl,
  sortCodeTasks,
  togglePinnedRepo,
} from "./codeTasks"

let seq = 0
function job(partial: Partial<AgentJob>): AgentJob {
  seq += 1
  return {
    id: partial.id ?? `job-${seq}`,
    userId: "u1",
    kgId: "",
    workspaceId: "ws",
    status: "completed",
    prompt: "do a thing",
    model: "m",
    billingMode: "ditto_tokens",
    timeoutSeconds: 900,
    tools: [],
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostMillicents: 0,
    runtimeSeconds: 0,
    attempt: 1,
    maxAttempts: 1,
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    ...partial,
  }
}

describe("repoRefFromUrl", () => {
  it.each([
    ["https://github.com/Omniaura/Ditto-App", "omniaura/ditto-app"],
    ["https://github.com/omniaura/ditto-app.git", "omniaura/ditto-app"],
    ["https://github.com/omniaura/ditto-app/", "omniaura/ditto-app"],
    ["git@github.com:omniaura/ditto-app.git", "omniaura/ditto-app"],
    ["omniaura/ditto-app", "omniaura/ditto-app"],
    ["github.com/omniaura/ditto-app", "omniaura/ditto-app"],
  ])("normalises %s to %s", (input, key) => {
    expect(repoRefFromUrl(input).key).toBe(key)
  })

  it("keeps the display casing and derives name/owner", () => {
    const ref = repoRefFromUrl("https://github.com/Omniaura/Ditto-App")
    expect(ref).toMatchObject({
      fullName: "Omniaura/Ditto-App",
      name: "Ditto-App",
      owner: "Omniaura",
    })
  })

  it("expands a bare owner/repo into a GitHub URL", () => {
    expect(repoRefFromUrl("omniaura/backend").url).toBe(
      "https://github.com/omniaura/backend"
    )
  })

  it("maps empty and missing repos to the no-repo bucket", () => {
    expect(repoRefFromUrl("").key).toBe(NO_REPO_KEY)
    expect(repoRefFromUrl(null).key).toBe(NO_REPO_KEY)
    expect(repoRefFromUrl("   ").key).toBe(NO_REPO_KEY)
  })

  it("groups a non-GitHub remote with itself", () => {
    const a = repoRefFromUrl("https://gitlab.com/team/proj.git")
    const b = repoRefFromUrl("https://gitlab.com/team/proj")
    expect(a.key).toBe(b.key)
    expect(a.fullName).toBe("team/proj")
  })
})

describe("workflow task organization", () => {
  const source = {
    recipeId: "daily-audit",
    recipeName: "Daily data-exfiltration audit",
    runId: "run-one",
    stepId: "scan",
    stepName: "Scan",
  }
  it("groups separate daily runs by trusted source while preserving manual tasks", () => {
    const jobs = [
      job({ id: "old", workflowId: "fanout-one", workflowSource: source }),
      job({
        id: "new",
        workflowId: "fanout-two",
        workflowSource: { ...source, runId: "run-two" },
      }),
      job({ id: "manual", title: "My custom title" }),
    ]
    const entries = groupWorkflowTasks(jobs)
    expect(entries).toHaveLength(2)
    expect(entries.find((entry) => entry.kind === "workflow")).toMatchObject({
      key: "recipe:daily-audit",
      name: source.recipeName,
      tasks: expect.arrayContaining([
        expect.objectContaining({ id: "old" }),
        expect.objectContaining({ id: "new" }),
      ]),
    })
    expect(entries.find((entry) => entry.kind === "task")).toMatchObject({
      job: { id: "manual" },
    })
  })
  it("groups native workflow jobs that have no fanout workflow ID", () => {
    expect(groupWorkflowTasks([job({ workflowSource: source })])).toMatchObject(
      [{ kind: "workflow", key: "recipe:daily-audit", name: source.recipeName }]
    )
  })
  it("does not infer recurring origins from identical prompts or labels", () => {
    const groups = groupWorkflowTasks([
      job({ workflowId: "one", prompt: "## Daily audit" }),
      job({ workflowId: "two", prompt: "## Daily audit" }),
    ])
    expect(groups).toHaveLength(2)
    expect(
      groups.map((entry) => entry.kind === "workflow" && entry.key)
    ).toEqual(["run:one", "run:two"])
  })
  it("uses the prompt when a worker label is only whitespace", () => {
    expect(
      codeTaskTitle(
        job({ subjobLabel: " \n \t", prompt: "## Audit repositories" })
      )
    ).toBe("Audit repositories")
  })
  it("accepts a translated empty-title fallback without changing custom titles", () => {
    expect(codeTaskTitle(job({ prompt: " ", subjobLabel: " " }), "Tâche")).toBe(
      "Tâche"
    )
    expect(codeTaskTitle(job({ title: "Task", prompt: " " }), "Tâche")).toBe(
      "Task"
    )
  })
  it("shows plain worker and prompt fallbacks but leaves custom titles intact", () => {
    expect(
      codeTaskTitle(job({ prompt: "## **Audit backend**\nFull instructions" }))
    ).toBe("Audit backend")
    expect(
      codeTaskTitle(
        job({ prompt: "## Workflow goal", subjobLabel: "- `Audit app`" })
      )
    ).toBe("Audit app")
    expect(
      codeTaskTitle(
        job({ title: "# My chosen title", prompt: "something else" })
      )
    ).toBe("# My chosen title")
  })
})

describe("sortCodeTasks", () => {
  it("orders newest activity first with a stable id tiebreak", () => {
    const rows = sortCodeTasks([
      job({ id: "b", updatedAt: "2026-09-01T00:00:00Z" }),
      job({ id: "c", updatedAt: "2026-09-03T00:00:00Z" }),
      job({ id: "a", updatedAt: "2026-09-01T00:00:00Z" }),
    ])
    expect(rows.map((row) => row.id)).toEqual(["c", "a", "b"])
  })
})

describe("groupCodeTasksByRepo", () => {
  const jobs = [
    job({
      id: "app-old",
      repoUrl: "https://github.com/omniaura/ditto-app",
      updatedAt: "2026-09-01T00:00:00Z",
    }),
    job({
      id: "app-new",
      repoUrl: "https://github.com/omniaura/ditto-app.git",
      updatedAt: "2026-09-05T00:00:00Z",
      status: "running",
    }),
    job({
      id: "backend",
      repoUrl: "https://github.com/omniaura/backend",
      updatedAt: "2026-09-04T00:00:00Z",
      status: "awaiting_approval",
    }),
    job({
      id: "infra",
      repoUrl: "omniaura/infra",
      updatedAt: "2026-09-02T00:00:00Z",
    }),
    job({ id: "scratch", repoUrl: null, updatedAt: "2026-09-09T00:00:00Z" }),
    job({
      id: "docx",
      executionKind: "docx",
      repoUrl: "https://github.com/omniaura/ditto-app",
      updatedAt: "2026-09-10T00:00:00Z",
    }),
  ]

  it("groups spellings of one repo together and drops non-code jobs", () => {
    const groups = groupCodeTasksByRepo(jobs, { sort: "recent" })
    const app = groups.find((group) => group.repo.key === "omniaura/ditto-app")
    expect(app?.tasks.map((task) => task.id)).toEqual(["app-new", "app-old"])
    expect(app?.activeCount).toBe(1)
    expect(
      groups.flatMap((group) => group.tasks).some((task) => task.id === "docx")
    ).toBe(false)
  })

  it("sorts by recent activity and sinks the no-repo bucket", () => {
    const groups = groupCodeTasksByRepo(jobs, { sort: "recent" })
    expect(groups.map((group) => group.repo.key)).toEqual([
      "omniaura/ditto-app",
      "omniaura/backend",
      "omniaura/infra",
      NO_REPO_KEY,
    ])
  })

  it("honours the manual order and appends unordered repos by recency", () => {
    const groups = groupCodeTasksByRepo(jobs, {
      sort: "manual",
      order: ["omniaura/infra", "omniaura/backend"],
    })
    expect(groups.map((group) => group.repo.key)).toEqual([
      "omniaura/infra",
      "omniaura/backend",
      "omniaura/ditto-app",
      NO_REPO_KEY,
    ])
  })

  it("floats pinned repos to the top in pin order, in either sort", () => {
    for (const sort of ["recent", "manual"] as const) {
      const groups = groupCodeTasksByRepo(jobs, {
        sort,
        pinned: ["omniaura/infra", "omniaura/backend"],
      })
      expect(groups.slice(0, 2).map((group) => group.repo.key)).toEqual([
        "omniaura/infra",
        "omniaura/backend",
      ])
      expect(groups[0].pinned).toBe(true)
    }
  })

  it("shows extra (pinned) repos that have no tasks yet", () => {
    const groups = groupCodeTasksByRepo([], {
      sort: "recent",
      pinned: ["omniaura/empty"],
      extraRepos: [repoRefFromUrl("https://github.com/omniaura/empty")],
    })
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ pinned: true, tasks: [] })
  })
})

describe("manual order + pins", () => {
  it("moves a repo within the visible order and ignores the no-repo bucket", () => {
    const visible = ["a", "b", "c", NO_REPO_KEY]
    expect(moveRepoInOrder(visible, "b", -1)).toEqual(["b", "a", "c"])
    expect(moveRepoInOrder(visible, "c", 1)).toEqual(["a", "b", "c"])
    expect(moveRepoInOrder(visible, "a", -1)).toEqual(["a", "b", "c"])
  })

  it("moves past hidden projects without disturbing their positions", () => {
    const all = ["a", "empty", "b", NO_REPO_KEY]
    expect(moveRepoInOrder(all, "b", -1, ["a", "b"])).toEqual([
      "b",
      "empty",
      "a",
    ])
    expect(moveRepoInOrder(all, "b", 1, ["a", "b"])).toEqual([
      "a",
      "empty",
      "b",
    ])
  })

  it("toggles pins but never pins the no-repo bucket", () => {
    expect(togglePinnedRepo([], "a")).toEqual(["a"])
    expect(togglePinnedRepo(["a", "b"], "a")).toEqual(["b"])
    expect(togglePinnedRepo([], NO_REPO_KEY)).toEqual([])
  })
})

describe("code task prefs", () => {
  beforeEach(() => localStorage.clear())

  it("parses garbage to defaults", () => {
    expect(parseCodeTaskPrefs(null)).toEqual({
      view: "repo",
      sort: "recent",
      collapsed: [],
      pinned: [],
      order: [],
    })
    expect(
      parseCodeTaskPrefs({ view: "x", sort: 3, pinned: ["a", 2] })
    ).toMatchObject({ view: "repo", sort: "recent", pinned: ["a"] })
  })

  it("round-trips per account", () => {
    persistCodeTaskPrefs("u1", {
      view: "list",
      sort: "manual",
      collapsed: ["x"],
      pinned: ["a"],
      order: ["a", "b"],
    })
    expect(loadCodeTaskPrefs("u1").view).toBe("list")
    expect(loadCodeTaskPrefs("u2").view).toBe("repo")
  })
})

describe("codeGateState", () => {
  const connected = (installationId: number | null): GitHubStatus => ({
    connected: true,
    reauthorizationRequired: false,
    connection: {
      id: "c",
      githubLogin: "maya",
      githubUserId: 1,
      avatarUrl: "",
      installationId,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dittoAccounts: [],
  })
  const disconnected: GitHubStatus = {
    ...connected(null),
    connected: false,
    connection: null,
  }
  const base = {
    isPending: false,
    isPlaceholderData: false,
    isError: false,
    installed: undefined,
    installationPending: false,
  }

  it.each([
    [
      "placeholder disconnected answer is still loading",
      { ...base, isPlaceholderData: true, status: disconnected },
      "loading",
    ],
    ["pending", { ...base, isPending: true, status: undefined }, "loading"],
    [
      "error with no answer",
      { ...base, isError: true, status: undefined },
      "error",
    ],
    ["not connected", { ...base, status: disconnected }, "connect"],
    [
      "grant revoked",
      { ...base, status: { ...connected(1), reauthorizationRequired: true } },
      "reconnect",
    ],
    ["stored installation id", { ...base, status: connected(42) }, "ready"],
    [
      "backend confirms the installation",
      { ...base, status: connected(null), installed: true },
      "ready",
    ],
    [
      "backend says not installed",
      { ...base, status: connected(null), installed: false },
      "install",
    ],
    [
      "installation check in flight",
      { ...base, status: connected(null), installationPending: true },
      "loading",
    ],
    [
      "backend cannot say (older backend)",
      { ...base, status: connected(null) },
      "unverified",
    ],
    [
      "background error keeps the last real answer",
      { ...base, isError: true, status: connected(42) },
      "ready",
    ],
  ] as const)("%s", (_name, input, expected) => {
    expect(codeGateState(input)).toBe(expected)
  })

  it("lets ready and unverified gates start tasks, nothing else", () => {
    expect(codeGateAllowsStart("ready")).toBe(true)
    expect(codeGateAllowsStart("unverified")).toBe(true)
    for (const state of [
      "loading",
      "error",
      "connect",
      "reconnect",
      "install",
    ] as const) {
      expect(codeGateAllowsStart(state)).toBe(false)
    }
  })
})

describe("groupCodeTasksByRepo with projects", () => {
  const projects = new Map([
    [
      "p1",
      {
        id: "p1",
        name: "backend + ditto-app",
        repos: [
          { url: "https://github.com/omniaura/backend" },
          { url: "https://github.com/omniaura/ditto-app" },
        ],
      },
    ],
    [
      "p2",
      {
        id: "p2",
        name: "infra",
        repos: [],
        lastActivityAt: "2026-09-01T12:00:00.000Z",
      },
    ],
  ])

  it("groups a task under its project, others under their repository", () => {
    const groups = groupCodeTasksByRepo(
      [
        job({
          id: "a",
          projectId: "p1",
          repoUrl: "https://github.com/omniaura/backend",
          updatedAt: "2026-09-03T00:00:00.000Z",
        }),
        job({
          id: "b",
          projectId: "unknown",
          repoUrl: "https://github.com/omniaura/landing",
          updatedAt: "2026-09-02T00:00:00.000Z",
        }),
        job({ id: "c", updatedAt: "2026-09-01T00:00:00.000Z" }),
      ],
      { sort: "recent", projects }
    )
    expect(groups.map((group) => group.repo.key)).toEqual([
      "project:p1",
      "omniaura/landing",
      "project:p2",
      NO_REPO_KEY,
    ])
    expect(groups[0].repo).toMatchObject({
      fullName: "backend + ditto-app",
      projectId: "p1",
      repoUrls: [
        "https://github.com/omniaura/backend",
        "https://github.com/omniaura/ditto-app",
      ],
    })
    expect(groups[0].tasks.map((task) => task.id)).toEqual(["a"])
    // A listed project with no tasks still shows, as a one-click start.
    expect(groups[2].tasks).toEqual([])
  })
})

describe("latestRunPerTask", () => {
  it("shows a Router task's thread once, as its newest run", () => {
    const rows = latestRunPerTask([
      job({ id: "a1", threadId: "t-a", createdAt: "2026-09-01T00:00:00.000Z" }),
      job({ id: "a2", threadId: "t-a", createdAt: "2026-09-02T00:00:00.000Z" }),
      job({ id: "legacy" }),
      job({ id: "a0", threadId: "t-a", createdAt: "2026-08-30T00:00:00.000Z" }),
      job({ id: "b1", threadId: "t-b", createdAt: "2026-09-01T00:00:00.000Z" }),
    ])
    expect(rows.map((row) => row.id).sort()).toEqual(["a2", "b1", "legacy"])
  })
})

describe("filterCodeTasks & codeTaskNeedsAttention", () => {
  const tasks = [
    job({
      id: "run-1",
      status: "running",
      title: "Fix authz middleware",
      repoUrl: "https://github.com/ditto-assistant/backend",
      harness: "claude-code",
    }),
    job({
      id: "appr-1",
      status: "awaiting_approval",
      title: "Deploy migration",
      repoUrl: "https://github.com/ditto-assistant/backend",
    }),
    job({
      id: "fail-1",
      status: "failed",
      title: "Lint failures on mobile",
      repoUrl: "https://github.com/ditto-assistant/ditto-app",
      canResume: true,
    }),
    job({
      id: "done-1",
      status: "completed",
      title: "Add unit tests",
      repoUrl: "https://github.com/ditto-assistant/ditto-app",
    }),
  ]

  it("identifies awaiting_approval and resumable failed tasks as needing attention", () => {
    expect(codeTaskNeedsAttention(tasks[0])).toBe(false)
    expect(codeTaskNeedsAttention(tasks[1])).toBe(true)
    expect(codeTaskNeedsAttention(tasks[2])).toBe(true)
    expect(
      codeTaskNeedsAttention(job({ status: "failed", canResume: false }))
    ).toBe(false)
    expect(codeTaskNeedsAttention(tasks[3])).toBe(false)
  })

  it("filters by status bucket and search query across title, repo, and harness", () => {
    expect(filterCodeTasks(tasks, "", "all").map((t) => t.id)).toEqual([
      "run-1",
      "appr-1",
      "fail-1",
      "done-1",
    ])
    expect(filterCodeTasks(tasks, "", "active").map((t) => t.id)).toEqual([
      "run-1",
      "appr-1",
    ])
    expect(filterCodeTasks(tasks, "", "attention").map((t) => t.id)).toEqual([
      "appr-1",
      "fail-1",
    ])
    expect(filterCodeTasks(tasks, "", "failed").map((t) => t.id)).toEqual([
      "fail-1",
    ])
    expect(
      filterCodeTasks(tasks, "claude-code", "all").map((t) => t.id)
    ).toEqual(["run-1"])
    expect(
      filterCodeTasks(tasks, "ditto-app", "attention").map((t) => t.id)
    ).toEqual(["fail-1"])
    expect(filterCodeTasks(tasks, "nonexistent", "all")).toEqual([])
    const multiRepo = job({
      id: "multi-1",
      status: "running",
      title: "Cross-repo refactor",
      repoUrl: "https://github.com/ditto-assistant/backend",
      repoUrls: [
        "https://github.com/ditto-assistant/backend",
        "https://github.com/ditto-assistant/landing-astro",
      ],
    })
    expect(
      filterCodeTasks([multiRepo], "landing-astro", "all").map((t) => t.id)
    ).toEqual(["multi-1"])
  })
})
