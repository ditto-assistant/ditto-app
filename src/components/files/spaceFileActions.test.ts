import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  copiedFile,
  copyFieldValue,
  copyPath,
  filePathProblem,
  freeCopyNumber,
  movedFile,
  moveFieldValue,
  nameExtension,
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
    expect(copyFieldValue(file, 1)).toBe(shown)
    expect(copiedFile(file, shown)).toEqual({
      path: saved,
      title: shown.split("/").pop(),
    })
    // Into another Space it keeps both its name and its path.
    expect(copiedFile(file, copyFieldValue(file, 0), 0)).toEqual({
      path,
      title,
    })
  })
  it("numbers a copy when its name is taken (DITTO-5345)", async () => {
    const file = stored("Docs/notes.txt.md", "notes.txt")
    const taken = new Set([file.path, "Docs/notes copy.txt.md"])
    const isTaken = async (path: string) => taken.has(path)
    expect(await freeCopyNumber(file, 1, isTaken)).toBe(2)
    expect(copyFieldValue(file, 2)).toBe("Docs/notes copy 2.txt")
    expect(copiedFile(file, "Docs/notes copy 2.txt", 2)).toEqual({
      path: "Docs/notes copy 2.txt.md",
      title: "notes copy 2.txt",
    })
    taken.add("Docs/notes copy 2.txt.md")
    expect(await freeCopyNumber(file, 1, isTaken)).toBe(3)
    // Another Space keeps the name itself when it is free there.
    expect(await freeCopyNumber(file, 0, async () => false)).toBe(0)
    expect(await freeCopyNumber(file, 0, isTaken)).toBe(3)
    // With every name taken, the first one stays for the person to change.
    expect(await freeCopyNumber(file, 1, async () => true)).toBe(1)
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
  it("renames a moved file to the typed name (DITTO-4916)", () => {
    const text = stored("notes.txt.md", "notes.txt")
    expect(moveFieldValue(text)).toBe("notes.txt")
    expect(movedFile(text, "Other/renamed.txt")).toEqual({
      path: "Other/renamed.txt.md",
      title: "renamed.txt",
    })
    // A file that an earlier move left with two names gets one again.
    expect(
      movedFile(stored("Other/renamed.md", "a.md"), "Other/renamed.md")
    ).toEqual({ path: "Other/renamed.md", title: "renamed.md" })
  })
  it.each([
    ["Untitled document 1f2e.md", "Untitled document", "Untitled document"],
    ["plan.md", "Q3/Q4 plan", "plan.md"],
    ["plan.md", "Q3\\Q4 plan", "plan.md"],
    ["bx_1.png", "Screenshot", "Screenshot"],
  ])("moves %s without renaming it", (path, title, shown) => {
    const file = stored(path, title, !path.endsWith(".png"))
    expect(moveFieldValue(file)).toBe(shown)
    expect(movedFile(file, `Other/${shown}`)).toEqual({
      path: `Other/${path}`,
      title,
    })
  })
  it("keeps a title with a slash when copying to another Space", () => {
    const file = stored("Docs/Notes 12-31.md", "Notes 12/31")
    const value = copyFieldValue(file, 0)
    expect(value).toBe("Docs/Notes 12-31.md")
    expect(copiedFile(file, value, 0)).toEqual({
      path: "Docs/Notes 12-31.md",
      title: "Notes 12/31",
    })
  })
  it.each([
    ["", "empty"],
    ["  ", "empty"],
    ["Trips/", "ends-with-slash"],
    ["Trips/Plan.md/", "ends-with-slash"],
    ["/Plan.md", "starts-with-slash"],
    ["a//Plan.md", "empty-folder"],
    ["a/../Plan.md", "dots"],
    ["a\\b.md", "backslash"],
    ["Plan.md ", "outer-space"],
    ["Plan.html", "extension"],
    ["Trips/Plan.md", null],
  ])("names what is wrong with %j (DITTO-5159)", (typed, problem) => {
    expect(filePathProblem(typed, "Plan.md")).toBe(problem)
  })
  it.each([
    ["Docs/plan.md", ".md"],
    ["notes.txt.md", ".txt"],
    ["Budget.xlsx.md", ".xlsx"],
    ["v1.2/notes", ""],
  ])("offers the ending people see for %s", (path, extension) => {
    expect(nameExtension(path)).toBe(extension)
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
