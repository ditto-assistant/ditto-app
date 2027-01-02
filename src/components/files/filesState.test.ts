import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { ChatAgent } from "@/api/chatAgents"
import {
  agentTitleLabel,
  artifactMatchesCategory,
  artifactMatchesSource,
  buildAgentFilterOptions,
  codeRunBase,
  groupCodeRuns,
  isLegacyAppArtifact,
  loadProjectEntrypoint,
  type ProjectSummary,
  sortArtifacts,
  sortProjects,
} from "./filesState"

const mocks = vi.hoisted(() => ({
  listArtifacts: vi.fn(),
}))

vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  listAgentArtifactsPage: mocks.listArtifacts,
}))

const artifact = (overrides: Partial<AgentArtifact> = {}): AgentArtifact => ({
  id: "artifact-1",
  userId: "user-1",
  agentId: "main",
  path: "notes.md",
  title: "Notes",
  artifactType: "document",
  fileType: "md",
  contentType: "text/markdown",
  content: "",
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: "",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  revision: 1,
  editable: true,
  sizeBytes: 0,
  totalLines: 0,
  createdAt: "",
  updatedAt: "",
  ...overrides,
})

describe("V2 Files shared state", () => {
  afterEach(() => vi.clearAllMocks())

  it.each([
    ["video/mp4", false],
    ["audio/mp4", true],
    ["application/octet-stream", true],
  ])("keeps %s MP4 in its MIME-authoritative collection", (mime, audio) => {
    const file = artifact({
      artifactType: "attachment",
      fileType: "mp4",
      path: "clip.mp4",
      contentType: mime,
    })
    expect(artifactMatchesCategory(file, "all")).toBe(true)
    expect(artifactMatchesCategory(file, "audio")).toBe(audio)
    expect(artifactMatchesCategory(file, "docs")).toBe(false)
  })

  it("keeps projects and media out of the Docs collection", () => {
    expect(artifactMatchesCategory(artifact(), "docs")).toBe(true)
    expect(
      artifactMatchesCategory(
        artifact({ metadata: { projectDir: "pizza-app" } }),
        "docs"
      )
    ).toBe(false)
    expect(
      artifactMatchesCategory(
        artifact({
          artifactType: "image",
          fileType: "png",
          contentType: "image/png",
        }),
        "docs"
      )
    ).toBe(false)
    expect(
      artifactMatchesCategory(
        artifact({
          artifactType: "attachment",
          fileType: "mp3",
          contentType: "audio/mpeg",
        }),
        "audio"
      )
    ).toBe(true)
  })

  it("allows every opened file type except bookmarks into Recents", () => {
    expect(artifactMatchesCategory(artifact(), "recents")).toBe(true)
    expect(
      artifactMatchesCategory(
        artifact({ metadata: { projectDir: "pizza-app" } }),
        "recents"
      )
    ).toBe(true)
    expect(
      artifactMatchesCategory(artifact({ artifactType: "bookmark" }), "recents")
    ).toBe(false)
  })

  it("classifies generated, user-shared, and received artifacts", () => {
    const generated = artifact({ sourcePairID: "pair-1" })
    const sharedWithDitto = artifact({
      artifactType: "attachment",
      originalFilename: "notes.md",
    })
    const sharedWithMe = artifact({
      userId: "user-2",
      sourcePairID: "pair-2",
    })

    expect(artifactMatchesSource(generated, "generated", "user-1")).toBe(true)
    expect(
      artifactMatchesSource(sharedWithDitto, "shared-with-ditto", "user-1")
    ).toBe(true)
    expect(
      artifactMatchesSource(sharedWithMe, "shared-with-me", "user-1")
    ).toBe(true)
    expect(artifactMatchesSource(sharedWithMe, "generated", "user-1")).toBe(
      false
    )
  })

  it("sorts Files like an OS directory", () => {
    const alpha = artifact({
      id: "alpha",
      title: "Alpha",
      sizeBytes: 20,
      updatedAt: "2026-07-22T12:00:00Z",
    })
    const bravo = artifact({
      id: "bravo",
      title: "Bravo",
      sizeBytes: 100,
      updatedAt: "2026-07-20T12:00:00Z",
    })
    const charlie = artifact({
      id: "charlie",
      title: "Charlie",
      sizeBytes: 50,
      updatedAt: "2026-07-24T12:00:00Z",
    })

    expect(sortArtifacts([charlie, bravo, alpha], "name")).toEqual([
      alpha,
      bravo,
      charlie,
    ])
    expect(sortArtifacts([alpha, bravo, charlie], "date")).toEqual([
      charlie,
      alpha,
      bravo,
    ])
    expect(sortArtifacts([alpha, bravo, charlie], "size")).toEqual([
      bravo,
      charlie,
      alpha,
    ])

    const projects: ProjectSummary[] = [
      {
        agentId: "main",
        projectDir: "small",
        name: "Alpha project",
        description: "",
        projectType: "app",
        entrypoint: "index.html",
        repos: [],
        serviceURL: "",
        fileCount: 2,
        hasBackend: false,
        createdAt: "2026-07-20T12:00:00Z",
        updatedAt: "2026-07-20T12:00:00Z",
      },
      {
        agentId: "main",
        projectDir: "large",
        name: "Bravo project",
        description: "",
        projectType: "app",
        entrypoint: "index.html",
        repos: [],
        serviceURL: "",
        fileCount: 20,
        hasBackend: false,
        createdAt: "2026-07-22T12:00:00Z",
        updatedAt: "2026-07-22T12:00:00Z",
      },
    ]

    expect(sortProjects(projects, "size")).toEqual([projects[1], projects[0]])
  })

  it("opens a project entrypoint in the active graph", async () => {
    const entrypoint = artifact({
      path: "pizza-app/index.html",
      title: "Pizza app",
      fileType: "html",
      contentType: "text/html",
    })
    mocks.listArtifacts.mockResolvedValue({
      items: [entrypoint],
      page: 1,
      pageSize: 1,
      total: 1,
    })
    const project: ProjectSummary = {
      agentId: "main",
      projectDir: "pizza-app",
      name: "Pizza app",
      description: "",
      projectType: "app",
      entrypoint: "index.html",
      repos: [],
      serviceURL: "",
      fileCount: 1,
      hasBackend: false,
      createdAt: "",
      updatedAt: "",
    }

    await expect(
      loadProjectEntrypoint(project, "app_workspace_user")
    ).resolves.toEqual(entrypoint)
    expect(mocks.listArtifacts).toHaveBeenCalledWith("main", {
      path: "pizza-app/index.html",
      projectDir: "pizza-app",
      page: 1,
      pageSize: 1,
      compact: true,
      kg: "app_workspace_user",
    })
  })
})

describe("isLegacyAppArtifact", () => {
  it("recognizes standalone HTML files in the legacy apps folder", () => {
    expect(
      isLegacyAppArtifact(
        artifact({
          path: "apps/freelancer-tax-calc.html",
          fileType: "html",
          contentType: "text/html",
        })
      )
    ).toBe(true)
    expect(
      isLegacyAppArtifact(
        artifact({
          path: "apps/readme.md",
          fileType: "markdown",
          contentType: "text/markdown",
        })
      )
    ).toBe(false)
    expect(
      isLegacyAppArtifact(
        artifact({
          path: "apps/current/index.html",
          fileType: "html",
          contentType: "text/html",
          metadata: { projectDir: "current" },
        })
      )
    ).toBe(false)
  })
})

const chatAgent = (overrides: Partial<ChatAgent> = {}): ChatAgent =>
  ({
    id: "agent-1",
    kind: "chat",
    name: "Agent one",
    mainThreadId: "",
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 1,
    lastActivityAt: null,
    metadata: {},
    connections: [],
    ...overrides,
  }) as ChatAgent

describe("agentTitleLabel", () => {
  it.each([
    ["inference:ditto-code", "Ditto Code"],
    ["inference:ditto-code-0a1b2c3d", "Ditto Code"],
    ["inference:work", "work"],
    ["Launch", "Launch"],
    ["ditto-code", "ditto-code"],
    ["", ""],
  ])("shows %j as %j", (title, label) => {
    expect(agentTitleLabel(title)).toBe(label)
  })
})

describe("buildAgentFilterOptions", () => {
  it("names the Ditto Code endpoint, listed or known only by its thread", () => {
    const listed = buildAgentFilterOptions({
      mainLabel: "Ditto",
      unknownLabel: "Unknown agent",
      agents: [chatAgent({ id: "code", name: "inference:ditto-code" })],
    })
    const byThread = buildAgentFilterOptions({
      mainLabel: "Ditto",
      unknownLabel: "Unknown agent",
      agents: [],
      artifactAgentIds: ["code"],
      sessionTitles: new Map([["code", "inference:ditto-code"]]),
    })
    for (const options of [listed, byThread])
      expect(options.map((option) => option.label)).toEqual([
        "Ditto",
        "Ditto Code",
      ])
  })

  it("lists an agent the server knows even when it owns no loaded file", () => {
    const options = buildAgentFilterOptions({
      mainLabel: "Ditto",
      unknownLabel: "Unknown agent",
      agents: [
        chatAgent({
          id: "external:slack-1",
          kind: "connector",
          name: "Slack",
          metadata: { provider: "slack" },
        }),
      ],
      // Page one is all main's — which is exactly why deriving the rows from
      // it hid every chat app.
      artifactAgentIds: ["main", "main"],
    })

    expect(options.map((option) => option.label)).toEqual(["Ditto", "Slack"])
  })

  it("folds a chat app's per-thread agents into one selectable row", () => {
    const options = buildAgentFilterOptions({
      mainLabel: "Ditto",
      unknownLabel: "Unknown agent",
      agents: [
        chatAgent({
          id: "external:telegram-1",
          kind: "connector",
          name: "Telegram",
          metadata: { provider: "telegram" },
        }),
        chatAgent({
          id: "external:telegram-2",
          kind: "connector",
          name: "Telegram",
          metadata: { provider: "telegram" },
        }),
      ],
    })

    const telegram = options.find((option) => option.label === "Telegram")
    expect(telegram?.agentIds).toEqual([
      "external:telegram-1",
      "external:telegram-2",
    ])
  })

  it("keeps differently named clients apart despite a shared provider", () => {
    // Everything that is not a recognised chat app reports provider "ditto",
    // so folding on the provider merged cursor, mcp and ditto-code into one.
    const options = buildAgentFilterOptions({
      mainLabel: "Ditto",
      unknownLabel: "Unknown agent",
      agents: ["cursor", "mcp", "ditto-code"].map((name) =>
        chatAgent({
          id: `external:${name}`,
          kind: "connector",
          name,
          metadata: { provider: "ditto" },
        })
      ),
    })

    expect(options.map((option) => option.label)).toEqual([
      "Ditto",
      "cursor",
      "ditto-code",
      "mcp",
    ])
  })

  it("keeps a row for an agent that owns files but has left the roster", () => {
    const options = buildAgentFilterOptions({
      mainLabel: "Ditto",
      unknownLabel: "Unknown agent",
      agents: [],
      artifactAgentIds: ["retired-agent"],
      sessionTitles: new Map([["retired-agent", "Launch"]]),
    })

    expect(options.map((option) => option.id)).toEqual([
      "main",
      "retired-agent",
    ])
    expect(options[1].label).toBe("Launch")
  })

  it("gathers agents without a known name in one row, never showing an id", () => {
    const build = (namesPending: boolean, selectedId?: string) =>
      buildAgentFilterOptions({
        mainLabel: "Ditto",
        unknownLabel: "Unknown agent",
        agents: [],
        artifactAgentIds: ["aaaa-147f7b", "bbbb-25c001"],
        namesPending,
        selectedId,
      }).slice(1)

    expect(build(false)).toMatchObject([
      { label: "Unknown agent", agentIds: ["aaaa-147f7b", "bbbb-25c001"] },
    ])
    // A name may still arrive.
    expect(build(true)).toEqual([])
    // A filter opened on one agent keeps selecting only that agent.
    expect(
      build(false, "aaaa-147f7b").map(({ id, agentIds }) => [id, agentIds])
    ).toContainEqual(["aaaa-147f7b", ["aaaa-147f7b"]])
  })

  it("skips archived and deleted agents", () => {
    const options = buildAgentFilterOptions({
      mainLabel: "Ditto",
      unknownLabel: "Unknown agent",
      agents: [
        chatAgent({ id: "gone", name: "Gone", status: "deleted" }),
        chatAgent({ id: "old", name: "Old", status: "archived" }),
        chatAgent({ id: "here", name: "Here" }),
      ],
    })

    expect(options.map((option) => option.label)).toEqual(["Ditto", "Here"])
  })
})

describe("groupCodeRuns", () => {
  const project = (
    projectDir: string,
    extra: Partial<ProjectSummary> = {}
  ): ProjectSummary => ({
    agentId: "main",
    projectDir,
    name: "ditto-app",
    description: "",
    projectType: "code",
    entrypoint: "index.html",
    repos: ["ditto-assistant/ditto-app"],
    serviceURL: "",
    fileCount: 1,
    hasBackend: false,
    createdAt: "",
    updatedAt: "",
    ...extra,
  })
  const job = "a5c786e3a70740649dc4085631bcc7c6"

  it("folds every kind of run on a repository into one row, in place", () => {
    const site = project("my-site", { projectType: "app", repos: [] })
    const runs = [
      project(`ditto-app-job-${job}`),
      project(`ditto-app-workflow-${job}`),
      project("ditto-app-1a2b3c4d", { agentId: "ditto-code" }),
    ]
    const rows = groupCodeRuns([runs[0], site, runs[1], runs[2]])
    expect(rows).toEqual([
      {
        kind: "runs",
        key: "runs:ditto-app",
        name: "ditto-app",
        folder: "ditto-app",
        runs,
      },
      { kind: "project", key: "project:main:my-site", project: site },
    ])
  })

  it("keeps a single run, and runs on different repositories, apart", () => {
    const rows = groupCodeRuns([
      project(`ditto-app-job-${job}`),
      project(`backend-job-${job}`),
    ])
    expect(rows.map((row) => row.kind)).toEqual(["project", "project"])
  })

  it.each([
    ["an app", project(`shop-job-${job}`, { projectType: "app" })],
    ["a repository's own folder", project("ditto-app")],
    [
      "a dated folder without a repository",
      project("notes-20261210", { repos: [] }),
    ],
  ])("does not take %s for a run", (_name, row) => {
    expect(codeRunBase(row)).toBeNull()
  })

  it("knows the workspace of a task without a repository", () => {
    expect(codeRunBase(project("workspace-1a2b3c4d", { repos: [] }))).toBe(
      "workspace"
    )
  })
})
