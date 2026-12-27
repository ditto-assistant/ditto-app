import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  copiedFile,
  copyFieldValue,
  copyPath,
  spaceFileLink,
  validFilePath,
} from "./spaceFileActions"

const stored = (path: string, title: string, editable = true) =>
  ({
    path,
    title,
    editable,
    contentType: editable ? "text/markdown" : "image/png",
    fileType: editable ? "markdown" : "png",
    artifactType: editable ? "markdown" : "attachment",
  }) as AgentArtifact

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
    expect(copyPath("a/notes.txt.md")).toBe("a/notes copy.txt.md")
    expect(copyPath("Budget.xlsx.md")).toBe("Budget copy.xlsx.md")
  })
  it.each([
    ["notes.txt.md", "notes.txt", "notes copy.txt", "notes copy.txt.md"],
    [
      "Docs/plan.md",
      "Q3 v1.2 plan",
      "Docs/Q3 v1.2 plan copy",
      "Docs/plan copy.md",
    ],
    [
      "Budget.xlsx.md",
      "Budget.xlsx",
      "Budget copy.xlsx",
      "Budget copy.xlsx.md",
    ],
  ])("suggests a copy of %s by its shown name", (path, title, shown, saved) => {
    const file = stored(path, title)
    expect(copyFieldValue(file, true)).toBe(shown)
    expect(copiedFile(file, shown)).toEqual({
      path: saved,
      title: shown.split("/").pop(),
    })
    // Into another Space it keeps both its name and its path.
    expect(copiedFile(file, copyFieldValue(file, false))).toEqual({
      path,
      title,
    })
  })
  it("saves a typed copy name as the title and keeps the stored type", () => {
    const text = stored("Docs/notes.txt.md", "notes.txt")
    expect(copiedFile(text, "Docs/draft.txt")).toEqual({
      path: "Docs/draft.txt.md",
      title: "draft.txt",
    })
    // The folder is part of the field, so clearing it copies to the root.
    expect(copiedFile(text, "notes.txt")).toEqual({
      path: "notes.txt.md",
      title: "notes.txt",
    })
    expect(
      copiedFile(stored("bx_1.png", "Screenshot", false), "Flights")
    ).toEqual({ path: "Flights.png", title: "Flights" })
    // A different type still fails validation.
    expect(
      validFilePath(copiedFile(text, "Docs/draft.html").path, text.path)
    ).toBe(false)
    expect(validFilePath(copiedFile(text, "Docs/").path, text.path)).toBe(false)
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
