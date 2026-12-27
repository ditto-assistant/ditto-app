import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const fetchDittoAPIOrThrowMock = vi.hoisted(() => vi.fn())
const fetchWithDittoHeadersMock = vi.hoisted(() => vi.fn())

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: fetchDittoAPIOrThrowMock,
}))
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: fetchWithDittoHeadersMock,
}))

import {
  agentArtifactContentPath,
  agentArtifactCreatePath,
  agentArtifactReadPath,
  AgentArtifactSchema,
  agentProjectDeletePath,
  copySpaceFile,
  createAgentArtifact,
  deleteAgentProject,
  DeleteAgentProjectResponseSchema,
  fetchAgentArtifactContent,
  listAgentArtifactsPage,
  readAgentArtifactDetail,
  updateAgentArtifactBinary,
} from "./agentArtifacts"

beforeEach(() => {
  fetchDittoAPIOrThrowMock.mockReset()
  fetchWithDittoHeadersMock.mockReset()
})

describe("agentArtifactContentPath", () => {
  it("accepts DOCX metadata without exposing a signed storage URL", () => {
    expect(
      AgentArtifactSchema.parse({
        id: "docx-1",
        agentId: "main",
        path: "docs/report.docx",
        title: "Report",
        artifactType: "attachment",
        fileType: "docx",
        contentType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        revision: 1,
        editable: false,
        sizeBytes: 42,
        totalLines: 0,
      })
    ).toMatchObject({ downloadURL: "", fileURL: "", previewURL: "" })
  })

  it("builds the authenticated binary body route with graph scope", () => {
    expect(agentArtifactContentPath("agent/a", "word doc", "kg/a")).toBe(
      "/api/v5/agents/agent%2Fa/artifacts/word%20doc/content?kg=kg%2Fa"
    )
    expect(agentArtifactContentPath("main", "a1")).toBe(
      "/api/v5/agents/main/artifacts/a1/content"
    )
  })

  it("asks for an attachment disposition when downloading", () => {
    expect(
      agentArtifactContentPath("main", "a1", "kg/a", { download: true })
    ).toBe("/api/v5/agents/main/artifacts/a1/content?kg=kg%2Fa&download=1")
    expect(agentArtifactContentPath("main", "a1", "", { download: true })).toBe(
      "/api/v5/agents/main/artifacts/a1/content?download=1"
    )
  })

  it("uses Ditto auth headers and returns the streaming response", async () => {
    const response = new Response("body", { status: 200 })
    fetchWithDittoHeadersMock.mockResolvedValue(response)
    await expect(
      fetchAgentArtifactContent("main", "docx-1", {
        kg: "company",
      })
    ).resolves.toBe(response)
    expect(fetchWithDittoHeadersMock.mock.calls[0][0]("user")).toBe(
      "/api/v5/agents/main/artifacts/docx-1/content?kg=company"
    )
    expect(fetchWithDittoHeadersMock.mock.calls[0][1]).toMatchObject({
      method: "GET",
      cache: "no-store",
      headers: { Accept: "application/octet-stream" },
    })
  })
})

describe("agentArtifactCreatePath", () => {
  it("scopes company graph creates and encodes the graph id", () => {
    expect(
      agentArtifactCreatePath("agent/a", "app_feedback-triager-51e1d2_owner/id")
    ).toBe(
      "/api/v5/agents/agent%2Fa/artifacts?kg=app_feedback-triager-51e1d2_owner%2Fid"
    )
  })

  it("keeps main-graph creates on the existing path", () => {
    expect(agentArtifactCreatePath("main")).toBe(
      "/api/v5/agents/main/artifacts"
    )
  })
})

describe("createAgentArtifact", () => {
  it("omits the binary discriminator for ordinary text creates", async () => {
    fetchDittoAPIOrThrowMock.mockResolvedValue({ id: "markdown-1" })
    await createAgentArtifact({
      agentId: "main",
      path: "docs/notes.md",
      title: "Notes",
      content: "# Notes",
    })
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][2].body).not.toHaveProperty(
      "contentBase64"
    )
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][2].body).toMatchObject({
      path: "docs/notes.md",
      content: "# Notes",
    })
  })

  it("sends native DOCX bytes and metadata without text coercion", async () => {
    fetchDittoAPIOrThrowMock.mockResolvedValue({ id: "docx-1" })
    await createAgentArtifact({
      agentId: "main",
      kg: "company-kg",
      path: "docs/Quarterly.docx",
      title: "Quarterly",
      artifactType: "attachment",
      fileType: "docx",
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      originalFilename: "Quarterly.docx",
      contentBase64: "UEsDBA==",
    })
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][0]()).toBe(
      "/api/v5/agents/main/artifacts?kg=company-kg"
    )
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][2]).toMatchObject({
      method: "POST",
      body: {
        path: "docs/Quarterly.docx",
        title: "Quarterly",
        artifactType: "attachment",
        content: "",
        fileType: "docx",
        contentType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        originalFilename: "Quarterly.docx",
        contentBase64: "UEsDBA==",
        conversationId: "",
        userMessage: "",
        assistantMessage: "",
        metadata: {},
      },
    })
  })
})

describe("agentArtifactReadPath", () => {
  it("builds the artifact detail path without optional query params", () => {
    expect(agentArtifactReadPath("main", "artifact-123")).toBe(
      "/api/v5/agents/main/artifacts/artifact-123"
    )
  })

  it("encodes kg and line-window query params", () => {
    expect(
      agentArtifactReadPath("agent/a", "artifact b", {
        kg: "app_zipcode-ai-f5896a_KRh3/sd",
        startLine: 1,
        endLine: 5000,
        maxLines: 5000,
      })
    ).toBe(
      "/api/v5/agents/agent%2Fa/artifacts/artifact%20b?kg=app_zipcode-ai-f5896a_KRh3%2Fsd&startLine=1&endLine=5000&maxLines=5000"
    )
  })
})

describe("deleteAgentProject", () => {
  it("encodes the agent, projectDir, and graph without treating slashes as path segments", () => {
    expect(
      agentProjectDeletePath(
        "agent/a",
        "apps/R&D #1/launch?now",
        "app_owner/id"
      )
    ).toBe(
      "/api/v5/agents/agent%2Fa/projects/apps%2FR%26D%20%231%2Flaunch%3Fnow?kg=app_owner%2Fid"
    )
  })

  it("issues DELETE against the encoded project path", async () => {
    fetchDittoAPIOrThrowMock.mockResolvedValue({ deleted: 2 })

    await expect(
      deleteAgentProject("main", "special/project #1", "kg/a")
    ).resolves.toEqual({ deleted: 2 })

    expect(fetchDittoAPIOrThrowMock).toHaveBeenCalledTimes(1)
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][0]()).toBe(
      "/api/v5/agents/main/projects/special%2Fproject%20%231?kg=kg%2Fa"
    )
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][2]).toEqual({
      method: "DELETE",
    })
  })

  it("treats an empty idempotent response as zero deletions", () => {
    expect(DeleteAgentProjectResponseSchema.parse({})).toEqual({ deleted: 0 })
    expect(DeleteAgentProjectResponseSchema.parse({ deleted: 0 })).toEqual({
      deleted: 0,
    })
  })
})

describe("listAgentArtifactsPage", () => {
  it("sends a Files surface with the same page request", async () => {
    fetchDittoAPIOrThrowMock.mockResolvedValue({ items: [] })

    await listAgentArtifactsPage("main", {
      surface: "documents",
      page: 2,
      pageSize: 1000,
      compact: true,
    })

    expect(fetchDittoAPIOrThrowMock.mock.calls[0][0]()).toBe(
      "/api/v5/agents/main/artifacts?page=2&pageSize=1000&surface=documents&compact=true"
    )
  })

  it("combines exact path and projectDir filters with encoded values", async () => {
    fetchDittoAPIOrThrowMock.mockResolvedValue({ items: [] })

    await listAgentArtifactsPage("agent/a", {
      path: "shared/index.html.md",
      projectDir: "project #1/original",
      pageSize: 1,
      compact: true,
      kg: "kg/a",
    })

    expect(fetchDittoAPIOrThrowMock.mock.calls[0][0]()).toBe(
      "/api/v5/agents/agent%2Fa/artifacts?page=1&pageSize=1&path=shared%2Findex.html.md&projectDir=project+%231%2Foriginal&compact=true&kg=kg%2Fa"
    )
  })

  it("serializes q for server-side text search", async () => {
    fetchDittoAPIOrThrowMock.mockResolvedValue({ items: [] })

    await listAgentArtifactsPage("main", { q: "muscle shoals", compact: true })

    expect(fetchDittoAPIOrThrowMock.mock.calls[0][0]()).toBe(
      "/api/v5/agents/main/artifacts?page=1&pageSize=10&q=muscle+shoals&compact=true"
    )
  })
})

describe("readAgentArtifactDetail", () => {
  it("retries a rejected line window as a full read", async () => {
    const expected = { content: "" }
    fetchDittoAPIOrThrowMock
      .mockRejectedValueOnce(
        new DittoHTTPError(400, "artifact has no readable lines")
      )
      .mockResolvedValueOnce(expected)

    await expect(
      readAgentArtifactDetail("main", "artifact-123", "kg-owner")
    ).resolves.toBe(expected)

    expect(fetchDittoAPIOrThrowMock).toHaveBeenCalledTimes(2)
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][0]()).toBe(
      "/api/v5/agents/main/artifacts/artifact-123?kg=kg-owner&startLine=1&endLine=5000&maxLines=5000"
    )
    expect(fetchDittoAPIOrThrowMock.mock.calls[1][0]()).toBe(
      "/api/v5/agents/main/artifacts/artifact-123?kg=kg-owner"
    )
  })

  it("does not hide non-range server failures", async () => {
    const failure = new DittoHTTPError(500, "storage failed")
    fetchDittoAPIOrThrowMock.mockRejectedValueOnce(failure)

    await expect(readAgentArtifactDetail("main", "artifact-123")).rejects.toBe(
      failure
    )
    expect(fetchDittoAPIOrThrowMock).toHaveBeenCalledTimes(1)
  })
})

describe("updateAgentArtifactBinary", () => {
  it("sends base64 bytes with optimistic revision and graph scope", async () => {
    fetchDittoAPIOrThrowMock.mockResolvedValue({ revision: 4 })
    await updateAgentArtifactBinary({
      agentId: "agent/a",
      artifactId: "word doc",
      contentBase64: "UEsDBA==",
      baseRevision: 3,
      title: "Report",
      kg: "kg/a",
    })
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][0]()).toBe(
      "/api/v5/agents/agent%2Fa/artifacts/word%20doc?kg=kg%2Fa"
    )
    expect(fetchDittoAPIOrThrowMock.mock.calls[0][2]).toEqual({
      method: "PATCH",
      body: {
        contentBase64: "UEsDBA==",
        baseRevision: 3,
        title: "Report",
      },
    })
  })
})

it("copies only an identified revision, with both Spaces explicit and the account pinned", async () => {
  fetchDittoAPIOrThrowMock.mockResolvedValue({ id: "new" })
  await copySpaceFile(
    {
      agentId: "main:space",
      artifactId: "file",
      source: "main",
      destination: "kg-team",
      revision: 7,
      path: "team/map.html",
      title: "map",
    },
    "user"
  )
  const [url, , options] = fetchDittoAPIOrThrowMock.mock.calls[0]
  expect(url()).toBe("/api/v5/agents/main%3Aspace/artifacts/file/copy")
  expect(options).toEqual({
    method: "POST",
    expectedUserID: "user",
    body: {
      source: "main",
      destination: "kg-team",
      revision: 7,
      path: "team/map.html",
      title: "map",
    },
  })
})

it("refuses missing or invalid source revisions before copying", async () => {
  fetchDittoAPIOrThrowMock.mockClear()
  for (const revision of [0, -1, 1.5, NaN]) {
    await expect(
      copySpaceFile(
        {
          agentId: "main",
          artifactId: "file",
          source: "main",
          destination: "team",
          revision,
          path: "notes.md",
          title: "notes",
        },
        "user"
      )
    ).rejects.toThrow("Invalid source revision")
  }
  expect(fetchDittoAPIOrThrowMock).not.toHaveBeenCalled()
})
