import { describe, expect, it } from "vitest"
import {
  artifactMoveDestinationPath,
  artifactPathAfterFolderMove,
  decodeArtifactMovePayload,
  encodeArtifactMovePayload,
  invalidFolderMoveReason,
} from "./artifactMove"

describe("artifactMove", () => {
  it("moves a file into a folder while preserving its stored filename", () => {
    expect(
      artifactMoveDestinationPath("reports/score.py.md", "archive/2026")
    ).toBe("archive/2026/score.py.md")
    expect(artifactMoveDestinationPath("reports/score.py.md", "")).toBe(
      "score.py.md"
    )
  })

  it("rewrites every path under a moved folder", () => {
    expect(
      artifactPathAfterFolderMove(
        "reports/daily/score.md",
        "reports",
        "archive"
      )
    ).toBe("archive/reports/daily/score.md")
  })

  it("rejects moving a folder onto itself or into a descendant", () => {
    expect(invalidFolderMoveReason("reports", "reports")).toBe("same")
    expect(invalidFolderMoveReason("reports", "reports/daily")).toBe(
      "descendant"
    )
    expect(invalidFolderMoveReason("reports", "archive")).toBeNull()
    expect(invalidFolderMoveReason("reports", "")).toBeNull()
  })

  it("round-trips a valid internal drag payload and rejects malformed data", () => {
    const payload = {
      kind: "file" as const,
      artifactId: "artifact-1",
      agentId: "agent-1",
      path: "reports/result.md",
    }
    expect(
      decodeArtifactMovePayload(encodeArtifactMovePayload(payload))
    ).toEqual(payload)
    expect(decodeArtifactMovePayload('{"kind":"file"}')).toBeNull()
    expect(decodeArtifactMovePayload("not json")).toBeNull()
  })
})
