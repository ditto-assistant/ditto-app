import { describe, expect, it } from "vitest"
import type {
  AgentArtifact,
  AgentArtifactListResult,
} from "@/api/agentArtifacts"
import { mergeAgentArtifactListPages } from "./useAgentArtifacts"

const artifact = (
  id: string,
  agentId: string,
  updatedAt: string
): AgentArtifact => ({
  id,
  userId: "user-1",
  agentId,
  path: `${id}.md`,
  title: id,
  artifactType: "markdown",
  fileType: "markdown",
  contentType: "text/markdown",
  content: "",
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  storageProvider: "",
  storageBucket: "",
  fileID: "",
  originalFilename: "",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  metadata: {},
  revision: 1,
  editable: true,
  sizeBytes: 0,
  totalLines: 0,
  createdAt: updatedAt,
  updatedAt,
})

const page = (
  items: AgentArtifact[],
  overrides: Partial<AgentArtifactListResult> = {}
): AgentArtifactListResult => ({
  items,
  page: 1,
  pageSize: 10,
  total: items.length,
  ...overrides,
})

describe("mergeAgentArtifactListPages", () => {
  it("combines all agent pages in newest-first order", () => {
    const merged = mergeAgentArtifactListPages(
      [
        page([artifact("main-old", "main", "2026-05-01T00:00:00.000Z")]),
        page([artifact("agent-new", "agent-1", "2026-05-02T00:00:00.000Z")]),
      ],
      1,
      10
    )

    expect(merged.items.map((item) => item.id)).toEqual([
      "agent-new",
      "main-old",
    ])
    expect(merged.total).toBe(2)
  })

  it("keeps fetching while any agent page has another page", () => {
    const merged = mergeAgentArtifactListPages(
      [
        page([artifact("main", "main", "2026-05-01T00:00:00.000Z")]),
        page([artifact("agent", "agent-1", "2026-05-02T00:00:00.000Z")], {
          nextPage: 2,
          total: 2,
        }),
      ],
      1,
      10
    )

    expect(merged.nextPage).toBe(2)
    expect(merged.total).toBe(3)
  })
})
