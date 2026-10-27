import { flush } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import {
  clearV2FilePreviewRequest,
  persistV2FileSelection,
  readV2FileSelection,
  requestV2FilePreview,
  resetV2FilePreviewRequests,
  resolveV2PreviewTarget,
  v2FilePreviewRequest,
} from "./v2FilePreview"

describe("resolveV2PreviewTarget", () => {
  it("routes an id to the V2 file previewer", () => {
    expect(resolveV2PreviewTarget("artifact-1", "agent-1")).toEqual({
      kind: "file",
      artifactId: "artifact-1",
      agentId: "agent-1",
    })
  })

  it("keeps the file target when the owning agent is unknown", () => {
    expect(resolveV2PreviewTarget("artifact-1")).toEqual({
      kind: "file",
      artifactId: "artifact-1",
      agentId: null,
    })
    expect(resolveV2PreviewTarget("artifact-1", "   ")).toEqual({
      kind: "file",
      artifactId: "artifact-1",
      agentId: null,
    })
  })

  it("trims ids so a padded deep link still resolves", () => {
    expect(resolveV2PreviewTarget("  artifact-1 ", " agent-1 ")).toEqual({
      kind: "file",
      artifactId: "artifact-1",
      agentId: "agent-1",
    })
  })

  it.each([undefined, null, "", "   "])(
    "falls back to the browser for %p",
    (value) => {
      expect(resolveV2PreviewTarget(value)).toEqual({ kind: "browser" })
    }
  )

  it("ignores a stray agent id when there is no file to open", () => {
    expect(resolveV2PreviewTarget("", "agent-1")).toEqual({ kind: "browser" })
  })
})

describe("v2 file preview requests", () => {
  beforeEach(() => {
    resetV2FilePreviewRequests()
    flush()
  })

  it("starts empty", () => {
    expect(v2FilePreviewRequest()).toBeNull()
  })

  it("publishes the requested file", () => {
    requestV2FilePreview("artifact-1", "agent-1")
    flush()
    expect(v2FilePreviewRequest()).toEqual({
      artifactId: "artifact-1",
      agentId: "agent-1",
      requestId: 1,
    })
  })

  it("gives repeat requests for the same file a fresh id", () => {
    requestV2FilePreview("artifact-1", "agent-1")
    requestV2FilePreview("artifact-1", "agent-1")
    flush()
    expect(v2FilePreviewRequest()?.requestId).toBe(2)
  })

  it("clears once the previewer has consumed the request", () => {
    requestV2FilePreview("artifact-1", null)
    flush()
    expect(v2FilePreviewRequest()?.artifactId).toBe("artifact-1")
    clearV2FilePreviewRequest()
    flush()
    expect(v2FilePreviewRequest()).toBeNull()
  })
})

describe("file selection recovery", () => {
  beforeEach(() => localStorage.clear())
  it("stores only file identifiers, scoped to user and canonical graph", () => {
    const selection = { artifactId: "artifact-1", agentId: "agent-1" }
    persistV2FileSelection("a", "app_team_owner", selection)
    expect(readV2FileSelection("a", "app_team_owner")).toEqual(selection)
    expect(readV2FileSelection("b", "app_team_owner")).toBeNull()
    expect(readV2FileSelection("a", "")).toBeNull()
    persistV2FileSelection("a", "app_team_owner", null)
    expect(readV2FileSelection("a", "app_team_owner")).toBeNull()
  })
})
