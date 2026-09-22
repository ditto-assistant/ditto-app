import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearV2FileDraft,
  readV2FileDraft,
  v2FileDraftKey,
  writeV2FileDraft,
} from "./v2FileDrafts"

const scope = {
  uid: "a",
  kgID: "app_team_owner",
  agentId: "main",
  artifactId: "file-1",
}
const draft = {
  content: "Local edits",
  sourceContent: "Original",
  baseRevision: 7,
}

describe("scoped local file recovery", () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })
  it("retains the original CAS base and text until a real save or discard", () => {
    expect(writeV2FileDraft(scope, draft)).toBe(true)
    expect(readV2FileDraft(scope)).toMatchObject({
      ...scope,
      ...draft,
      version: 1,
    })
    expect(clearV2FileDraft(scope)).toBe(true)
    expect(readV2FileDraft(scope)).toBeNull()
  })
  it.each([
    { uid: "b" },
    { kgID: "" },
    { agentId: "other" },
    { artifactId: "file-2" },
  ])("isolates %j", (change) => {
    writeV2FileDraft(scope, draft)
    expect(readV2FileDraft({ ...scope, ...change })).toBeNull()
  })
  it("rejects corrupted and mismatched records", () => {
    localStorage.setItem(v2FileDraftKey(scope), "bad json")
    expect(readV2FileDraft(scope)).toBeNull()
    writeV2FileDraft(scope, draft)
    const raw = JSON.parse(localStorage.getItem(v2FileDraftKey(scope))!)
    localStorage.setItem(
      v2FileDraftKey(scope),
      JSON.stringify({ ...raw, uid: "other" })
    )
    expect(readV2FileDraft(scope)).toBeNull()
  })
  it("reports storage failures without claiming persistence", () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota")
    })
    expect(writeV2FileDraft(scope, draft)).toBe(false)
    vi.spyOn(localStorage, "removeItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    expect(clearV2FileDraft(scope)).toBe(false)
  })
})
