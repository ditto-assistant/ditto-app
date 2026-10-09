import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { simulatorArtifactContentResponse } from "./agentsArtifactContent"
const mocks = vi.hoisted(() => ({ artifacts: [] as AgentArtifact[] }))
vi.mock("../mockFetchDittoAPI", () => ({
  simulatorArtifactsSnapshot: () => mocks.artifacts,
}))
afterEach(() => vi.unstubAllGlobals())
const url = new URL(
  "https://simulator.test/api/v5/agents/main/artifacts/catalog-test/content"
)
function artifact(overrides: Partial<AgentArtifact> = {}) {
  mocks.artifacts = [
    {
      id: "catalog-test",
      path: "test.txt",
      revision: 0,
      artifactType: "document",
      content: "hello",
      contentType: "text/plain",
      fileURL: "",
      downloadURL: "",
      previewURL: "",
      ...overrides,
    } as AgentArtifact,
  ]
}
describe("simulator artifact bytes", () => {
  it("preserves revision zero", async () => {
    artifact()
    expect(
      (await simulatorArtifactContentResponse(url, "GET"))?.headers.get(
        "X-Artifact-Revision"
      )
    ).toBe("0")
  })
  it("returns unavailable for a revoked catalog blob", async () => {
    artifact({ content: "", fileURL: "blob:revoked" })
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("revoked")))
    const response = await simulatorArtifactContentResponse(url, "GET")
    expect(response?.status).toBe(404)
    expect(await response?.json()).toEqual({
      error: "file content unavailable",
    })
  })
  it("retains successful asset bytes and revision", async () => {
    artifact({ content: "", fileURL: "blob:available" })
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("asset bytes"))
    )
    const response = await simulatorArtifactContentResponse(url, "GET")
    expect(response?.status).toBe(200)
    expect(await response?.text()).toBe("asset bytes")
    expect(response?.headers.get("X-Artifact-Revision")).toBe("0")
  })
  it("returns unavailable when an OK asset body transfer fails", async () => {
    artifact({ content: "", fileURL: "/interrupted-upload" })
    const asset = new Response("unreadable")
    vi.spyOn(asset, "blob").mockRejectedValue(new TypeError("interrupted body"))
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(asset))
    const response = await simulatorArtifactContentResponse(url, "GET")
    expect(response?.status).toBe(404)
    expect(await response?.json()).toEqual({
      error: "file content unavailable",
    })
  })
  it("does not read an unsuccessful asset response body", async () => {
    artifact({ content: "", fileURL: "/missing-upload" })
    const asset = new Response("missing", { status: 404 })
    const body = vi.spyOn(asset, "blob")
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(asset))
    expect((await simulatorArtifactContentResponse(url, "GET"))?.status).toBe(
      404
    )
    expect(body).not.toHaveBeenCalled()
  })
})
