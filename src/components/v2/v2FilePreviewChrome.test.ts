import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  v2PreviewDownloadName,
  v2PreviewStatusLabel,
  v2PreviewTitle,
} from "./v2FilePreviewChrome"

const artifact = (overrides: Partial<AgentArtifact> = {}) =>
  ({
    id: "artifact-1",
    agentId: "main",
    title: "",
    path: "",
    fileType: "",
    contentType: "",
    ...overrides,
  }) as AgentArtifact

describe("v2PreviewTitle", () => {
  it("falls back to File while the detail read is in flight", () => {
    expect(v2PreviewTitle()).toBe("File")
  })

  it("prefers the title", () => {
    expect(
      v2PreviewTitle(artifact({ title: "Q3 notes", path: "docs/q3.md" }))
    ).toBe("Q3 notes")
  })

  it("uses the uploaded filename when there is no title", () => {
    expect(
      v2PreviewTitle(artifact({ originalFilename: "scan.pdf", path: "a/b" }))
    ).toBe("scan.pdf")
  })

  it("shows the basename rather than the whole path", () => {
    expect(v2PreviewTitle(artifact({ path: "docs/reports/q3.md" }))).toBe(
      "q3.md"
    )
  })

  it("ignores whitespace-only names", () => {
    expect(v2PreviewTitle(artifact({ title: "   ", path: "docs/q3.md" }))).toBe(
      "q3.md"
    )
  })
})

describe("v2PreviewDownloadName", () => {
  it("keeps the extension by preferring the path basename over the title", () => {
    expect(
      v2PreviewDownloadName(
        artifact({ title: "Q3 revenue notes", path: "docs/q3.md" })
      )
    ).toBe("q3.md")
  })

  it("prefers the original upload filename", () => {
    expect(
      v2PreviewDownloadName(
        artifact({ originalFilename: "scan.pdf", path: "docs/q3.md" })
      )
    ).toBe("scan.pdf")
  })

  it("falls back to the file type when nothing is named", () => {
    expect(v2PreviewDownloadName(artifact({ fileType: "csv" }))).toBe(
      "file.csv"
    )
    expect(v2PreviewDownloadName(artifact())).toBe("file")
  })
})

describe("v2PreviewStatusLabel", () => {
  const base = {
    saving: false,
    renaming: false,
    deleting: false,
    sourceMode: false,
    editable: true,
  }

  it("says nothing when the file is just sitting there", () => {
    expect(v2PreviewStatusLabel(base)).toBe("")
    expect(v2PreviewStatusLabel({ ...base, sourceMode: true })).toBe("")
  })

  it("reports in-flight writes", () => {
    expect(v2PreviewStatusLabel({ ...base, saving: true })).toBe("Saving…")
    expect(v2PreviewStatusLabel({ ...base, renaming: true })).toBe("Renaming…")
    expect(v2PreviewStatusLabel({ ...base, deleting: true })).toBe("Deleting…")
  })

  it("ranks a delete above a save", () => {
    expect(
      v2PreviewStatusLabel({ ...base, saving: true, deleting: true })
    ).toBe("Deleting…")
  })

  it("warns that source cannot be edited on a read-only file", () => {
    expect(
      v2PreviewStatusLabel({ ...base, sourceMode: true, editable: false })
    ).toBe("Read-only")
  })
})
