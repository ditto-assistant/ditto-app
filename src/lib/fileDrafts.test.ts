import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearFileDraft,
  fileDraftKey,
  readFileDraft,
  writeFileDraft,
} from "./fileDrafts"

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
    expect(writeFileDraft(scope, draft)).toBe(true)
    expect(readFileDraft(scope)).toMatchObject({
      ...scope,
      ...draft,
      version: 1,
    })
    expect(clearFileDraft(scope)).toBe(true)
    expect(readFileDraft(scope)).toBeNull()
  })
  it.each([
    { uid: "b" },
    { kgID: "" },
    { agentId: "other" },
    { artifactId: "file-2" },
  ])("isolates %j", (change) => {
    writeFileDraft(scope, draft)
    expect(readFileDraft({ ...scope, ...change })).toBeNull()
  })
  it("rejects corrupted and mismatched records", () => {
    localStorage.setItem(fileDraftKey(scope), "bad json")
    expect(readFileDraft(scope)).toBeNull()
    writeFileDraft(scope, draft)
    const raw = JSON.parse(localStorage.getItem(fileDraftKey(scope))!)
    localStorage.setItem(
      fileDraftKey(scope),
      JSON.stringify({ ...raw, uid: "other" })
    )
    expect(readFileDraft(scope)).toBeNull()
  })
  it("reports storage failures without claiming persistence", () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota")
    })
    expect(writeFileDraft(scope, draft)).toBe(false)
    vi.spyOn(localStorage, "removeItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    expect(clearFileDraft(scope)).toBe(false)
  })
})
