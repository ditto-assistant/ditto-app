import { describe, expect, it } from "vitest"
import { createHomeReferenceCodec } from "./homeReferenceCodec"

describe("request-local Home references", () => {
  const id = "memory:long-original-account-source-123"
  const codec = createHomeReferenceCodec([id, "dataset:calendar"])
  it("uses short IDs consistently in sources, datasets, drafts and repair hints", () => {
    const prompt = {
      sources: [{ id, excerpt: id }],
      datasets: [{ id: "dataset:calendar" }],
      draft: { panels: [{ id: "card", body: id, sourceIds: [id] }] },
      allowedSourceIds: [id],
      allowedDatasetIds: ["dataset:calendar"],
    }
    expect(JSON.parse(codec.encode(JSON.stringify(prompt)))).toEqual({
      sources: [{ id: "source_1", excerpt: id }],
      datasets: [{ id: "source_2" }],
      draft: { panels: [{ id: "card", body: id, sourceIds: ["source_1"] }] },
      allowedSourceIds: ["source_1"],
      allowedDatasetIds: ["source_2"],
    })
  })
  it("restores only exact known references without rewriting text or card IDs", () => {
    const result = JSON.parse(
      codec.decode(
        '```json\n{"panels":[{"id":"source_1","body":"source_1","sourceIds":["source_1","source_2","source_999"]}]}\n```'
      )
    )
    expect(result.panels[0]).toEqual({
      id: "source_1",
      body: "source_1",
      sourceIds: [id, "dataset:calendar", "source_999"],
    })
  })
  it("leaves malformed output for the protocol validator", () => {
    expect(codec.decode('prefix {"panels":[]}')).toBe('prefix {"panels":[]}')
  })
})
