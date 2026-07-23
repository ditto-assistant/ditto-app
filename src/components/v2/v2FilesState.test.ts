import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  loadV2ProjectEntrypoint,
  v2ArtifactMatchesCategory,
  v2ArtifactMatchesSource,
  type V2ProjectSummary,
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
