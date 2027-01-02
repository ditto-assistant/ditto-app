import { Blob as NodeBlob } from "node:buffer"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { simulatorArtifactContentResponse } from "./agentsArtifactContent"
import { simulatorResponseBodyBytes } from "../simulatorLatency"
const mocks = vi.hoisted(() => ({ artifacts: [] as AgentArtifact[] }))
vi.mock("../mockFetchDittoAPI", () => ({
  simulatorArtifactsSnapshot: () => mocks.artifacts,
}))
// Use the Blob implementation paired with Node's native Response; jsdom's
// browser Blob otherwise becomes the literal string "[object Blob]" on Node 26.
beforeEach(() => vi.stubGlobal("Blob", NodeBlob))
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
  it.each(["inline", "blob", "bookmark", "missing"])(
    "registers JSON bytes for the %s path without cloning",
    async (kind) => {
      const text = JSON.stringify({ text: "Synthetic café 🌱" })
      artifact({
        content: kind === "inline" ? text : "",
        contentType: "application/json",
        fileURL: kind === "blob" ? "blob:json-upload" : "",
        ...(kind === "bookmark"
          ? {
              artifactType: "bookmark",
              metadata: { text: "Synthetic café 🌱" },
            }
          : {}),
      })
      if (kind === "missing") mocks.artifacts = []
      if (kind === "blob")
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(text)))
      const response = (await simulatorArtifactContentResponse(url, "GET"))!
      const decoded = await response.text()
      expect(simulatorResponseBodyBytes(response)).toBe(
        new TextEncoder().encode(decoded).byteLength
      )
      expect(JSON.parse(decoded)).toEqual(
        kind === "missing"
          ? { error: "artifact not found" }
          : { text: "Synthetic café 🌱" }
      )
    }
  )
  it.each(["blob:uploaded", "data:text/plain,uploaded"])(
    "serves a non-catalog upload backed by %s",
    async (fileURL) => {
      artifact({ id: "uploaded-test", content: "", fileURL })
      const fetch = vi.fn().mockResolvedValue(new Response("uploaded bytes"))
      vi.stubGlobal("fetch", fetch)
      const uploadURL = new URL(
        url.toString().replace("catalog-test", "uploaded-test")
      )
      const response = await simulatorArtifactContentResponse(uploadURL, "GET")
      expect(fetch).toHaveBeenCalledWith(fileURL)
      expect(response?.status).toBe(200)
      expect(await response?.text()).toBe("uploaded bytes")
    }
  )
  it.each(["rejection", "non-OK", "body transfer"])(
    "tries a later asset after the first asset fails with %s",
    async (failure) => {
      artifact({ content: "", fileURL: "blob:stale", previewURL: "/available" })
      const fetch = vi.fn()
      if (failure === "rejection") {
        fetch.mockRejectedValueOnce(new TypeError("revoked"))
      } else if (failure === "non-OK") {
        fetch.mockResolvedValueOnce(new Response("missing", { status: 404 }))
      } else {
        const interrupted = new Response("unreadable")
        vi.spyOn(interrupted, "blob").mockRejectedValue(
          new TypeError("interrupted")
        )
        fetch.mockResolvedValueOnce(interrupted)
      }
      fetch.mockResolvedValueOnce(new Response("fallback bytes"))
      vi.stubGlobal("fetch", fetch)
      const response = await simulatorArtifactContentResponse(url, "GET")
      expect(fetch.mock.calls).toEqual([["blob:stale"], ["/available"]])
      expect(response?.status).toBe(200)
      expect(await response?.text()).toBe("fallback bytes")
      expect(response?.headers.get("X-Artifact-Revision")).toBe("0")
    }
  )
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
  it("cancels an unsuccessful asset response body without reading it", async () => {
    artifact({ content: "", fileURL: "/missing-upload" })
    const asset = new Response("missing", { status: 404 })
    const body = vi.spyOn(asset, "blob")
    const cancel = vi.spyOn(asset.body!, "cancel")
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(asset))
    expect((await simulatorArtifactContentResponse(url, "GET"))?.status).toBe(
      404
    )
    expect(body).not.toHaveBeenCalled()
    expect(cancel).toHaveBeenCalledOnce()
  })
})

describe("simulator spreadsheet bytes", () => {
  const workbookURL = new URL(url.href.replace(/content$/, "workbook"))
  const source = "https://simulator.test/member/attachments/workbooks/plan.xlsx"
  const spreadsheet = (content: string) =>
    artifact({
      path: "workbooks/plan.md",
      title: "Plan.xlsx",
      content,
      metadata: { workbookFormat: "xlsx" },
    })

  it("serves the upload a spreadsheet links to", async () => {
    spreadsheet(`[workbook-source]: ${source}`)
    const fetchUpload = vi.fn(async () => new Response("xlsx bytes"))
    vi.stubGlobal("fetch", fetchUpload)
    const response = await simulatorArtifactContentResponse(workbookURL, "GET")
    expect(fetchUpload).toHaveBeenCalledWith(source)
    expect(response?.status).toBe(200)
    expect(response?.headers.get("Content-Type")).toContain("spreadsheetml")
    expect(await response?.text()).toBe("xlsx bytes")
  })

  it("answers 404 when there is no upload to serve", async () => {
    spreadsheet("Just a note")
    const response = await simulatorArtifactContentResponse(workbookURL, "GET")
    expect(response?.status).toBe(404)
  })
})
