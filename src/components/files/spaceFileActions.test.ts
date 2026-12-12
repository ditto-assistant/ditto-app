import { describe, expect, it } from "vitest"
import { copyPath, spaceFileLink, validFilePath } from "./spaceFileActions"

describe("Library file actions", () => {
  it("links a file in its own nested Space without publishing it", () => {
    const link = new URL(
      spaceFileLink("acme/eng", { id: "file", agentId: "main:acme&x" })
    )
    expect(link.pathname).toBe("/files/all")
    expect(Object.fromEntries(link.searchParams)).toEqual({
      graph: "acme/eng",
      owner: "main:acme&x",
      artifact: "file",
    })
    expect(
      new URL(
        spaceFileLink("main", { id: "doc", agentId: "main" })
      ).searchParams.has("graph")
    ).toBe(false)
  })
  it("retains extensions when proposing copy names", () => {
    expect(copyPath("maps/overview.v1.html")).toBe("maps/overview.v1 copy.html")
    expect(copyPath("team.v2/notes")).toBe("team.v2/notes copy")
  })
  it("allows nested folders without changing the file type", () => {
    expect(validFilePath("Team notes/2026/Plan.md", "Plan.md")).toBe(true)
    for (const invalid of [
      "/Plan.md",
      "a//Plan.md",
      "a/../Plan.md",
      "a/./Plan.md",
      "Plan.html",
      "a\\b.md",
      "empty/",
    ]) {
      expect(validFilePath(invalid, "Plan.md")).toBe(false)
    }
  })
})
