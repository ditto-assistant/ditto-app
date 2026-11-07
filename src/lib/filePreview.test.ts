import { flush } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import {
  clearFilePreviewRequest,
  filePreviewRequest,
  persistFileSelection,
  readFileSelection,
  requestFilePreview,
  resetFilePreviewRequests,
  resolvePreviewTarget,
} from "./filePreview"

describe("resolvePreviewTarget", () => {
  it("routes an id to the V2 file previewer", () => {
    expect(resolvePreviewTarget("artifact-1", "agent-1")).toEqual({
      kind: "file",
      artifactId: "artifact-1",
      agentId: "agent-1",
    })
  })

  it("keeps the file target when the owning agent is unknown", () => {
    expect(resolvePreviewTarget("artifact-1")).toEqual({
      kind: "file",
      artifactId: "artifact-1",
      agentId: null,
    })
    expect(resolvePreviewTarget("artifact-1", "   ")).toEqual({
      kind: "file",
      artifactId: "artifact-1",
      agentId: null,
    })
  })

  it("trims ids so a padded deep link still resolves", () => {
    expect(resolvePreviewTarget("  artifact-1 ", " agent-1 ")).toEqual({
      kind: "file",
      artifactId: "artifact-1",
      agentId: "agent-1",
    })
  })

  it.each([undefined, null, "", "   "])(
    "falls back to the browser for %p",
    (value) => {
      expect(resolvePreviewTarget(value)).toEqual({ kind: "browser" })
    }
  )

  it("ignores a stray agent id when there is no file to open", () => {
    expect(resolvePreviewTarget("", "agent-1")).toEqual({ kind: "browser" })
  })
})

describe("v2 file preview requests", () => {
  beforeEach(() => {
    resetFilePreviewRequests()
    flush()
  })

  it("starts empty", () => {
    expect(filePreviewRequest()).toBeNull()
  })

  it("publishes the requested file", () => {
    requestFilePreview("artifact-1", "agent-1")
    flush()
    expect(filePreviewRequest()).toEqual({
      artifactId: "artifact-1",
      agentId: "agent-1",
      requestId: 1,
    })
  })

  it("gives repeat requests for the same file a fresh id", () => {
    requestFilePreview("artifact-1", "agent-1")
    requestFilePreview("artifact-1", "agent-1")
    flush()
    expect(filePreviewRequest()?.requestId).toBe(2)
  })

  it("clears once the previewer has consumed the request", () => {
    requestFilePreview("artifact-1", null)
    flush()
    expect(filePreviewRequest()?.artifactId).toBe("artifact-1")
    clearFilePreviewRequest()
    flush()
    expect(filePreviewRequest()).toBeNull()
  })
})

describe("file selection recovery", () => {
  beforeEach(() => localStorage.clear())
  it("stores only file identifiers, scoped to user and canonical graph", () => {
    const selection = { artifactId: "artifact-1", agentId: "agent-1" }
    persistFileSelection("a", "app_team_owner", selection)
    expect(readFileSelection("a", "app_team_owner")).toEqual(selection)
    expect(readFileSelection("b", "app_team_owner")).toBeNull()
    expect(readFileSelection("a", "")).toBeNull()
    persistFileSelection("a", "app_team_owner", null)
    expect(readFileSelection("a", "app_team_owner")).toBeNull()
  })
})
