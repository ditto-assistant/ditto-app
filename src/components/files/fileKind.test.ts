import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { fileKind } from "./FileDirectoryControls"

const artifact = (overrides: Partial<AgentArtifact>): AgentArtifact => ({
  id: "artifact-1",
  userId: "user-1",
  agentId: "main",
  path: "notes.md",
  title: "Notes",
  artifactType: "markdown",
  fileType: "md",
  contentType: "text/markdown",
  content: "",
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: "",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  revision: 1,
  editable: true,
  sizeBytes: 0,
  totalLines: 0,
  createdAt: "",
  updatedAt: "",
  ...overrides,
})

describe("fileKind", () => {
  // List rows carry no metadata, so the title is what marks a spreadsheet.
  it.each(["workbooks/1a2b.md", "Trip plans/1a2b.md"])(
    "names a Library spreadsheet stored at %s by what it is",
    (path) => {
      expect(fileKind(artifact({ path, title: "Untitled.xlsx" }))).toBe("XLSX")
    }
  )

  it("names a spreadsheet whose title lost its extension", () => {
    expect(
      fileKind(
        artifact({
          path: "workbooks/1a2b.md",
          title: "Budget",
          metadata: { workbookFormat: "xlsx" },
        })
      )
    ).toBe("XLSX")
  })

  it("keeps the extension of other files", () => {
    expect(fileKind(artifact({}))).toBe("MD")
    expect(
      fileKind(
        artifact({
          path: "sales.csv",
          title: "sales.csv",
          artifactType: "csv",
          fileType: "csv",
          contentType: "text/csv",
        })
      )
    ).toBe("CSV")
  })
})
