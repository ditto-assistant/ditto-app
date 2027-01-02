import type { AgentArtifact } from "@/api/agentArtifacts"
import type {
  LibraryActivityKind,
  LibraryFileType,
  LibraryItem,
} from "@/api/library"
import type { IconName } from "@/components/shell/Brand"
import { artifactIcon } from "@/components/files/fileIcons"
import { formatFileSize } from "@/components/files/fileSize"
import { msg, type TranslateFn } from "@/i18n"
import { fileIdentity } from "@/lib/filePreferences"
import { matchesSearchWords } from "@/lib/searchWords"

/**
 * The Library's tabs. `recents` is Suggested (recent activity across every
 * source); it keeps the historical id so `/files/recents` links still land
 * there. Folders drill into the older per-kind folders (docs, projects, audio)
 * and Memories.
 */
export type LibraryTab =
  | "recents"
  | "favorites"
  | "bookmarks"
  | "folders"
  | "images"
  | "all"

export const LIBRARY_TABS: ReadonlyArray<{
  id: LibraryTab
  label: string
}> = [
  { id: "recents", label: msg("Suggested") },
  { id: "favorites", label: msg("Favorites") },
  { id: "bookmarks", label: msg("Bookmarks") },
  { id: "folders", label: msg("Folders") },
  { id: "images", label: msg("Images") },
  { id: "all", label: msg("All") },
]

/** The File type filter's options, in the order ChatGPT's Library lists them. */
export type LibraryTypeFilter =
  | "image"
  | "document"
  | "spreadsheet"
  | "presentation"
  | "pdf"

export const LIBRARY_TYPE_FILTERS: ReadonlyArray<{
  id: LibraryTypeFilter
  label: string
}> = [
  { id: "image", label: msg("Images") },
  { id: "document", label: msg("Documents") },
  { id: "spreadsheet", label: msg("Spreadsheets") },
  { id: "presentation", label: msg("Presentations") },
  { id: "pdf", label: msg("PDFs") },
]

/** How many entries Suggested shows: a short list, not the whole library. */
const LIBRARY_SUGGESTED_LIMIT = 24

export type LibraryEntry =
  | {
      source: "ditto"
      key: string
      name: string
      fileType: LibraryFileType
      activityAt: number
      activityKind: "opened" | "updated"
      artifact: AgentArtifact
    }
  | {
      source: "google_drive"
      key: string
      name: string
      fileType: LibraryFileType
      activityAt: number
      activityKind: LibraryActivityKind
      item: LibraryItem
    }

const ICON_TO_TYPE: Partial<Record<IconName, LibraryFileType>> = {
  "file-image": "image",
  "file-doc": "document",
  "file-md": "document",
  "file-text": "document",
  "file-html": "document",
  "file-spreadsheet": "spreadsheet",
  "file-xls": "spreadsheet",
  "file-csv": "spreadsheet",
  "file-ppt": "presentation",
  "file-pdf": "pdf",
  "file-video": "video",
  "file-audio": "audio",
}

/** The Library's coarse type for one of Ditto's own files. */
export function artifactLibraryType(artifact: AgentArtifact): LibraryFileType {
  return ICON_TO_TYPE[artifactIcon(artifact, "docs")] ?? "other"
}

/** The file-type glyph for a Library type (Drive items and grid cards). */
export function libraryTypeIcon(fileType: LibraryFileType): IconName {
  switch (fileType) {
    case "document":
      return "file-doc"
    case "spreadsheet":
      return "file-spreadsheet"
    case "presentation":
      return "file-ppt"
    case "pdf":
      return "file-pdf"
    case "image":
      return "file-image"
    case "folder":
      return "folder"
    case "video":
      return "file-video"
    case "audio":
      return "file-audio"
    default:
      return "file-unknown"
  }
}

function timestamp(value: string | undefined): number {
  return Date.parse(value || "") || 0
}

export function dittoLibraryEntry(
  artifact: AgentArtifact,
  openedAt: number
): LibraryEntry {
  const updatedAt = timestamp(artifact.updatedAt || artifact.createdAt)
  const opened = openedAt > updatedAt
  return {
    source: "ditto",
    key: `ditto:${fileIdentity(artifact)}`,
    name: artifact.title || artifact.originalFilename || artifact.path,
    fileType: artifactLibraryType(artifact),
    activityAt: opened ? openedAt : updatedAt,
    activityKind: opened ? "opened" : "updated",
    artifact,
  }
}

export function driveLibraryEntry(item: LibraryItem): LibraryEntry {
  return {
    source: "google_drive",
    key: `drive:${item.id}`,
    name: item.name || "Untitled file",
    fileType: item.fileType,
    activityAt: timestamp(item.lastActivityAt),
    activityKind: item.lastActivityKind,
    item,
  }
}

export type LibrarySort = "date" | "name" | "size"

/** Zero when unknown: Google Drive files come without a size. */
export const entrySizeBytes = (entry: LibraryEntry): number =>
  entry.source === "ditto" ? (entry.artifact.sizeBytes ?? 0) : 0

/** What a row shows beside the name while the Library is sorted by size. */
export function formatLibrarySize(entry: LibraryEntry): string {
  const size = entrySizeBytes(entry)
  return size > 0 ? formatFileSize(size) : "—"
}

/** Newest activity first; name/size sorts keep Ditto's existing semantics. */
export function sortLibraryEntries(
  entries: readonly LibraryEntry[],
  sort: LibrarySort
): LibraryEntry[] {
  return [...entries].sort((left, right) => {
    if (sort === "name")
      return left.name.localeCompare(right.name, undefined, {
        numeric: true,
        sensitivity: "base",
      })
    if (sort === "size") {
      const bySize = entrySizeBytes(right) - entrySizeBytes(left)
      if (bySize) return bySize
    }
    return (
      right.activityAt - left.activityAt || left.key.localeCompare(right.key)
    )
  })
}

/**
 * Suggested: the most recently active entries, in the chosen order. Recency
 * picks them whatever the sort, so A–Z or size can't push a new file out.
 */
export function suggestedLibraryEntries(
  entries: readonly LibraryEntry[],
  sort: LibrarySort
): LibraryEntry[] {
  const recent = sortLibraryEntries(entries, "date").slice(
    0,
    LIBRARY_SUGGESTED_LIMIT
  )
  return sort === "date" ? recent : sortLibraryEntries(recent, sort)
}

export function libraryEntryMatchesTypes(
  entry: LibraryEntry,
  types: ReadonlySet<LibraryTypeFilter>
): boolean {
  return types.size === 0 || types.has(entry.fileType as LibraryTypeFilter)
}

export function libraryEntryMatchesQuery(
  entry: LibraryEntry,
  query: string
): boolean {
  const haystack =
    entry.source === "ditto"
      ? [
          entry.artifact.title,
          entry.artifact.path,
          entry.artifact.originalFilename,
        ]
      : [entry.item.name]
  return matchesSearchWords(haystack.filter(Boolean).join(" "), query)
}

/**
 * "Opened 2h ago", "Edited yesterday", "Created Sep 3" — the Last activity
 * column. Sentence-shaped, so it takes `t`.
 */
export function formatLibraryActivity(
  entry: Pick<LibraryEntry, "activityAt" | "activityKind">,
  t: TranslateFn,
  now = Date.now(),
  compact = false
): string {
  const at = entry.activityAt
  const kind = entry.activityKind
  if (!at) return compact ? "—" : t(msg("No recent activity"))
  const elapsed = Math.max(0, now - at)
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  let when: string
  if (elapsed < minute) when = t(msg("just now"))
  else if (elapsed < hour)
    when = t(msg("{{n}}m ago"), { n: Math.floor(elapsed / minute) })
  else if (elapsed < day)
    when = t(msg("{{n}}h ago"), { n: Math.floor(elapsed / hour) })
  else if (elapsed < 2 * day) when = t(msg("yesterday"))
  else if (elapsed < 7 * day)
    when = t(msg("{{n}}d ago"), { n: Math.floor(elapsed / day) })
  else {
    const date = new Date(at)
    when = date.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      ...(date.getFullYear() !== new Date(now).getFullYear()
        ? { year: "numeric" }
        : {}),
    })
  }
  if (compact) return when
  switch (kind) {
    case "created":
      return t(msg("Created {{when}}"), { when })
    case "edited":
      return t(msg("Edited {{when}}"), { when })
    case "updated":
      return t(msg("Updated {{when}}"), { when })
    default:
      return t(msg("Opened {{when}}"), { when })
  }
}
