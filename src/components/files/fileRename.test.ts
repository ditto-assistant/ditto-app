import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { renamedFile, renameSelection, renameValue } from "./fileRename"

const file = (over: Partial<AgentArtifact>) =>
  ({
    title: "Plan",
    path: "docs/plan-1f2e.md",
    artifactType: "markdown",
    fileType: "markdown",
    contentType: "text/markdown",
    editable: true,
    ...over,
  }) as AgentArtifact

describe("renamedFile", () => {
  it("keeps the folder and the stored extension", () => {
    expect(renamedFile(file({}), " Roadmap ")).toEqual({
      path: "docs/Roadmap.md",
      title: "Roadmap",
    })
  })

  it("keeps an uploaded text file stored as .txt.md", () => {
    const notes = file({ title: "notes.txt", path: "notes.txt.md" })
    expect(renamedFile(notes, "ideas.txt")).toEqual({
      path: "ideas.txt.md",
      title: "ideas.txt",
    })
  })

  it("remembers a text file's extension when the new name has none", () => {
    const notes = file({ title: "notes.txt", path: "Docs/notes.txt.md" })
    const renamed = { path: "Docs/ideas.txt.md", title: "ideas" }
    expect(renamedFile(notes, "ideas")).toEqual(renamed)
    expect(renamedFile(file(renamed), "plans")).toEqual({
      path: "Docs/plans.txt.md",
      title: "plans",
    })
    expect(renamedFile(file(renamed), "plans.txt")).toEqual({
      path: "Docs/plans.txt.md",
      title: "plans.txt",
    })
  })

  it("keeps .xlsx on a spreadsheet's list row, which has no metadata", () => {
    const row = file({
      title: "Untitled.xlsx",
      path: "workbooks/1f2e.md",
      metadata: {},
    })
    expect(renamedFile(row, "Budget")).toEqual({
      path: "workbooks/Budget.xlsx.md",
      title: "Budget.xlsx",
    })
  })

  it("never changes the stored type of a file that can't be edited", () => {
    const image = file({
      title: "cat.png",
      path: "images/cat.png",
      artifactType: "attachment",
      fileType: "png",
      contentType: "image/png",
      editable: false,
    })
    expect(renamedFile(image, "dog.jpg")).toEqual({
      path: "images/dog.jpg.png",
      title: "dog.jpg",
    })
    expect(renamedFile(image, "dog.png")).toEqual({
      path: "images/dog.png",
      title: "dog.png",
    })
  })

  it("ignores an empty or unchanged name", () => {
    expect(renamedFile(file({}), "  ")).toBeNull()
    expect(renamedFile(file({}), "Plan")).toBeNull()
  })
})

describe("the rename field", () => {
  it("shows the path when the title has a slash", () => {
    expect(renameValue(file({ title: "a/b" }))).toBe("docs/plan-1f2e.md")
  })

  it("selects the name without folder or extension", () => {
    expect(renameSelection("docs/plan.md")).toEqual([5, 9])
    expect(renameSelection("Plan")).toEqual([0, 4])
  })
})
