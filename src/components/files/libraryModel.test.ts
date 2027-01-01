import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { LibraryItem } from "@/api/library"
import {
  artifactLibraryType,
  dittoLibraryEntry,
  driveLibraryEntry,
  formatLibraryActivity,
  formatLibrarySize,
  libraryEntryMatchesQuery,
  libraryEntryMatchesTypes,
  sortLibraryEntries,
} from "./libraryModel"
import { safeDriveURL } from "./FilesDirectory"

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

describe("libraryModel", () => {
  it("classifies Ditto files into the Library's types", () => {
    expect(artifactLibraryType(artifact({}))).toBe("document")
    expect(
      artifactLibraryType(
        artifact({ path: "a.png", fileType: "png", contentType: "image/png" })
      )
    ).toBe("image")
    expect(
      artifactLibraryType(
        artifact({
          path: "a.pdf",
          fileType: "pdf",
          contentType: "application/pdf",
        })
      )
    ).toBe("pdf")
    expect(
      artifactLibraryType(
        artifact({ path: "a.csv", fileType: "csv", contentType: "text/csv" })
      )
    ).toBe("spreadsheet")
  })

  it("dates a Ditto file by whichever is newer: opening it or its last change", () => {
    const opened = dittoLibraryEntry(
      artifact({}),
      Date.parse("2026-09-05T00:00:00Z")
    )
    expect(opened.activityKind).toBe("opened")
    expect(opened.activityAt).toBe(Date.parse("2026-09-05T00:00:00Z"))
    const updated = dittoLibraryEntry(artifact({}), 0)
    expect(updated.activityKind).toBe("updated")
    expect(updated.activityAt).toBe(Date.parse("2026-09-02T00:00:00Z"))
  })

  it("merges both sources newest first and filters by type and search", () => {
    const entries = sortLibraryEntries(
      [dittoLibraryEntry(artifact({}), 0), driveLibraryEntry(drive({}))],
      "date"
    )
    expect(entries.map((entry) => entry.name)).toEqual(["Budget", "Plan"])
    expect(
      entries.filter((entry) =>
        libraryEntryMatchesTypes(entry, new Set(["spreadsheet"]))
      )
    ).toHaveLength(1)
    expect(
      entries.filter((entry) => libraryEntryMatchesQuery(entry, "plan"))
    ).toHaveLength(1)
  })

  it("finds files by every typed word, in any order and without accents", () => {
    const entries = [
      dittoLibraryEntry(
        artifact({ title: "QA guide données", path: "docs/plan.md" }),
        0
      ),
      driveLibraryEntry(drive({ name: "QA guide données" })),
    ]
    const found = (query: string) =>
      entries.filter((entry) => libraryEntryMatchesQuery(entry, query)).length
    expect(found("guide  qa")).toBe(2)
    expect(found("donnees")).toBe(2)
    expect(found("guide missing")).toBe(0)
  })

  it("sorts by size, largest first, with files of unknown size last", () => {
    const entries = sortLibraryEntries(
      [
        driveLibraryEntry(drive({})),
        dittoLibraryEntry(artifact({ id: "tiny", sizeBytes: 1 }), 0),
        dittoLibraryEntry(artifact({ id: "large", sizeBytes: 2048 }), 0),
      ],
      "size"
    )
    expect(entries.map(formatLibrarySize)).toEqual(["2.0 KB", "1 B", "—"])
  })

  it("formats Last activity like the reference", () => {
    const now = Date.parse("2026-09-26T12:00:00Z")
    expect(
      formatLibraryActivity(
        { activityAt: now - 2 * 3_600_000, activityKind: "opened" },
        t,
        now
      )
    ).toBe("Opened 2h ago")
    expect(
      formatLibraryActivity(
        { activityAt: now - 30 * 3_600_000, activityKind: "edited" },
        t,
        now
      )
    ).toBe("Edited yesterday")
    expect(
      formatLibraryActivity({ activityAt: 0, activityKind: "opened" }, t, now)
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
