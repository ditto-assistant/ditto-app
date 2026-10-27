import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { ChatAgent } from "@/api/chatAgents"
import {
  loadV2ProjectEntrypoint,
  v2ArtifactMatchesCategory,
  v2ArtifactMatchesSource,
  v2BuildAgentFilterOptions,
  v2IsLegacyAppArtifact,
  type V2ProjectSummary,
  v2SortArtifacts,
  v2SortProjects,
} from "./v2FilesState"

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
    expect(v2ArtifactMatchesCategory(file, "all")).toBe(true)
    expect(v2ArtifactMatchesCategory(file, "audio")).toBe(audio)
    expect(v2ArtifactMatchesCategory(file, "docs")).toBe(false)
  })

  it("keeps projects and media out of the Docs collection", () => {
    expect(v2ArtifactMatchesCategory(artifact(), "docs")).toBe(true)
    expect(
      v2ArtifactMatchesCategory(
        artifact({ metadata: { projectDir: "pizza-app" } }),
        "docs"
      )
    ).toBe(false)
    expect(
      v2ArtifactMatchesCategory(
        artifact({
          artifactType: "image",
          fileType: "png",
          contentType: "image/png",
        }),
        "docs"
      )
    ).toBe(false)
    expect(
      v2ArtifactMatchesCategory(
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
    expect(v2ArtifactMatchesCategory(artifact(), "recents")).toBe(true)
    expect(
      v2ArtifactMatchesCategory(
        artifact({ metadata: { projectDir: "pizza-app" } }),
        "recents"
      )
    ).toBe(true)
    expect(
      v2ArtifactMatchesCategory(
        artifact({ artifactType: "bookmark" }),
        "recents"
      )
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

    expect(v2ArtifactMatchesSource(generated, "generated", "user-1")).toBe(true)
    expect(
      v2ArtifactMatchesSource(sharedWithDitto, "shared-with-ditto", "user-1")
    ).toBe(true)
    expect(
      v2ArtifactMatchesSource(sharedWithMe, "shared-with-me", "user-1")
    ).toBe(true)
    expect(v2ArtifactMatchesSource(sharedWithMe, "generated", "user-1")).toBe(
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

    expect(v2SortArtifacts([charlie, bravo, alpha], "name")).toEqual([
      alpha,
      bravo,
      charlie,
    ])
    expect(v2SortArtifacts([alpha, bravo, charlie], "date")).toEqual([
      charlie,
      alpha,
      bravo,
    ])
    expect(v2SortArtifacts([alpha, bravo, charlie], "size")).toEqual([
      bravo,
      charlie,
      alpha,
    ])

    const projects: V2ProjectSummary[] = [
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

    expect(v2SortProjects(projects, "size")).toEqual([projects[1], projects[0]])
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
    const project: V2ProjectSummary = {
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
      loadV2ProjectEntrypoint(project, "app_workspace_user")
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

describe("v2IsLegacyAppArtifact", () => {
  it("recognizes standalone HTML files in the legacy apps folder", () => {
    expect(
      v2IsLegacyAppArtifact(
        artifact({
          path: "apps/freelancer-tax-calc.html",
          fileType: "html",
          contentType: "text/html",
        })
      )
    ).toBe(true)
    expect(
      v2IsLegacyAppArtifact(
        artifact({
          path: "apps/readme.md",
          fileType: "markdown",
          contentType: "text/markdown",
        })
      )
    ).toBe(false)
    expect(
      v2IsLegacyAppArtifact(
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

describe("v2BuildAgentFilterOptions", () => {
  it("lists an agent the server knows even when it owns no loaded file", () => {
    const options = v2BuildAgentFilterOptions({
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

    expect(options.map((option) => option.label)).toEqual([
      "Main Agent",
      "Slack",
    ])
  })

  it("folds a chat app's per-thread agents into one selectable row", () => {
    const options = v2BuildAgentFilterOptions({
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
    const options = v2BuildAgentFilterOptions({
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
      "Main Agent",
      "cursor",
      "ditto-code",
      "mcp",
    ])
  })

  it("keeps a row for an agent that owns files but has left the roster", () => {
    const options = v2BuildAgentFilterOptions({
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

  it("skips archived and deleted agents", () => {
    const options = v2BuildAgentFilterOptions({
      agents: [
        chatAgent({ id: "gone", name: "Gone", status: "deleted" }),
        chatAgent({ id: "old", name: "Old", status: "archived" }),
        chatAgent({ id: "here", name: "Here" }),
      ],
    })

    expect(options.map((option) => option.label)).toEqual([
      "Main Agent",
      "Here",
    ])
  })
})
