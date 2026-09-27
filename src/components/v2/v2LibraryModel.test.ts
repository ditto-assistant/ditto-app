import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { LibraryItem } from "@/api/library"
import {
  formatV2LibraryActivity,
  v2ArtifactLibraryType,
  v2DittoLibraryEntry,
  v2DriveLibraryEntry,
  v2LibraryEntryMatchesQuery,
  v2LibraryEntryMatchesTypes,
  v2SortLibraryEntries,
} from "./v2LibraryModel"
import { safeDriveURL } from "./V2FilesDirectory"

const t = ((key: string, vars?: Record<string, unknown>) =>
  key.replace(/\{\{(\w+)\}\}/g, (_, name) =>
    String(vars?.[name] ?? "")
  )) as never

const artifact = (overrides: Partial<AgentArtifact>): AgentArtifact =>
  ({
    id: "a1",
    agentId: "main",
    title: "Plan",
    path: "Plan.md",
    artifactType: "document",
    fileType: "md",
    contentType: "text/markdown",
    sizeBytes: 10,
    createdAt: "2026-09-01T00:00:00Z",
    updatedAt: "2026-09-02T00:00:00Z",
    ...overrides,
  }) as AgentArtifact

const drive = (overrides: Partial<LibraryItem>): LibraryItem => ({
  id: "d1",
  provider: "google_drive",
  externalId: "x",
  name: "Budget",
  mimeType: "application/vnd.google-apps.spreadsheet",
  fileType: "spreadsheet",
  webUrl: "https://docs.google.com/spreadsheets/d/x/edit",
  lastActivityKind: "edited",
  firstActivityAt: "2026-09-01T00:00:00Z",
  lastActivityAt: "2026-09-03T00:00:00Z",
  lastThreadId: "",
  threadIds: [],
  favorite: false,
  hidden: false,
  ...overrides,
})

describe("v2LibraryModel", () => {
  it("classifies Ditto files into the Library's types", () => {
    expect(v2ArtifactLibraryType(artifact({}))).toBe("document")
    expect(
      v2ArtifactLibraryType(
        artifact({ path: "a.png", fileType: "png", contentType: "image/png" })
      )
    ).toBe("image")
    expect(
      v2ArtifactLibraryType(
        artifact({
          path: "a.pdf",
          fileType: "pdf",
          contentType: "application/pdf",
        })
      )
    ).toBe("pdf")
    expect(
      v2ArtifactLibraryType(
        artifact({ path: "a.csv", fileType: "csv", contentType: "text/csv" })
      )
    ).toBe("spreadsheet")
  })

  it("dates a Ditto file by whichever is newer: opening it or its last change", () => {
    const opened = v2DittoLibraryEntry(
      artifact({}),
      Date.parse("2026-09-05T00:00:00Z")
    )
    expect(opened.activityKind).toBe("opened")
    expect(opened.activityAt).toBe(Date.parse("2026-09-05T00:00:00Z"))
    const updated = v2DittoLibraryEntry(artifact({}), 0)
    expect(updated.activityKind).toBe("updated")
    expect(updated.activityAt).toBe(Date.parse("2026-09-02T00:00:00Z"))
  })

  it("merges both sources newest first and filters by type and search", () => {
    const entries = v2SortLibraryEntries(
      [v2DittoLibraryEntry(artifact({}), 0), v2DriveLibraryEntry(drive({}))],
      "date"
    )
    expect(entries.map((entry) => entry.name)).toEqual(["Budget", "Plan"])
    expect(
      entries.filter((entry) =>
        v2LibraryEntryMatchesTypes(entry, new Set(["spreadsheet"]))
      )
    ).toHaveLength(1)
    expect(
      entries.filter((entry) => v2LibraryEntryMatchesQuery(entry, "plan"))
    ).toHaveLength(1)
  })

  it("formats Last activity like the reference", () => {
    const now = Date.parse("2026-09-26T12:00:00Z")
    expect(
      formatV2LibraryActivity(
        { activityAt: now - 2 * 3_600_000, activityKind: "opened" },
        t,
        now
      )
    ).toBe("Opened 2h ago")
    expect(
      formatV2LibraryActivity(
        { activityAt: now - 30 * 3_600_000, activityKind: "edited" },
        t,
        now
      )
    ).toBe("Edited yesterday")
    expect(
      formatV2LibraryActivity({ activityAt: 0, activityKind: "opened" }, t, now)
    ).toBe("No recent activity")
  })

  it("only opens https Google file links", () => {
    expect(safeDriveURL("https://docs.google.com/document/d/x/edit")).toBe(
      "https://docs.google.com/document/d/x/edit"
    )
    for (const bad of [
      "javascript:alert(1)",
      "http://docs.google.com/x",
      "https://docs.google.com.evil.example/x",
      "not a url",
    ])
      expect(safeDriveURL(bad)).toBe("")
  })
})
