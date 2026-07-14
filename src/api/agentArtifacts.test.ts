import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const fetchDittoAPIOrThrowMock = vi.hoisted(() => vi.fn())

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: fetchDittoAPIOrThrowMock,
}))

import {
  agentProjectDeletePath,
  agentArtifactCreatePath,
  agentArtifactReadPath,
  deleteAgentProject,
  DeleteAgentProjectResponseSchema,
  listAgentArtifactsPage,
  readAgentArtifactDetail,
} from "./agentArtifacts"

beforeEach(() => {
  fetchDittoAPIOrThrowMock.mockReset()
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
