import type { AgentArtifact } from "@/api/agentArtifacts"
import type {
  LibraryActivityKind,
  LibraryFileType,
  LibraryItem,
} from "@/api/library"
import type { V2IconName } from "@/components/v2/V2Brand"
import { v2ArtifactIcon } from "@/components/v2/v2FileIcons"
import { msg, type TranslateFn } from "@/i18n"
import { v2FileIdentity } from "@/lib/v2FilePreferences"

/**
 * The Library's tabs. `recents` is Suggested (recent activity across every
 * source); it keeps the historical id so `/files/recents` links still land
 * there. Folders drill into the older per-kind folders (docs, projects, audio)
 * and Memories.
 */
export type V2LibraryTab =
  | "recents"
  | "favorites"
  | "folders"
  | "images"
  | "all"

export const V2_LIBRARY_TABS: ReadonlyArray<{
  id: V2LibraryTab
  label: string
}> = [
  { id: "recents", label: msg("Suggested") },
  { id: "favorites", label: msg("Favorites") },
  { id: "folders", label: msg("Folders") },
  { id: "images", label: msg("Images") },
  { id: "all", label: msg("All") },
]

/** The File type filter's options, in the order ChatGPT's Library lists them. */
export type V2LibraryTypeFilter =
  | "image"
  | "document"
  | "spreadsheet"
  | "presentation"
  | "pdf"

export const V2_LIBRARY_TYPE_FILTERS: ReadonlyArray<{
  id: V2LibraryTypeFilter
  label: string
}> = [
  { id: "image", label: msg("Images") },
  { id: "document", label: msg("Documents") },
  { id: "spreadsheet", label: msg("Spreadsheets") },
  { id: "presentation", label: msg("Presentations") },
  { id: "pdf", label: msg("PDFs") },
]

/** How many entries Suggested shows: a short list, not the whole library. */
export const V2_LIBRARY_SUGGESTED_LIMIT = 24

export type V2LibraryEntry =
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

const ICON_TO_TYPE: Partial<Record<V2IconName, LibraryFileType>> = {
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
export function v2ArtifactLibraryType(
  artifact: AgentArtifact
): LibraryFileType {
  return ICON_TO_TYPE[v2ArtifactIcon(artifact, "docs")] ?? "other"
}

/** The file-type glyph for a Library type (Drive items and grid cards). */
export function v2LibraryTypeIcon(fileType: LibraryFileType): V2IconName {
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

export function v2DittoLibraryEntry(
  artifact: AgentArtifact,
  openedAt: number
): V2LibraryEntry {
  const updatedAt = timestamp(artifact.updatedAt || artifact.createdAt)
  const opened = openedAt > updatedAt
  return {
    source: "ditto",
    key: `ditto:${v2FileIdentity(artifact)}`,
    name: artifact.title || artifact.originalFilename || artifact.path,
    fileType: v2ArtifactLibraryType(artifact),
    activityAt: opened ? openedAt : updatedAt,
    activityKind: opened ? "opened" : "updated",
    artifact,
  }
}

export function v2DriveLibraryEntry(item: LibraryItem): V2LibraryEntry {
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

export type V2LibrarySort = "date" | "name" | "size"

/** Newest activity first; name/size sorts keep Ditto's existing semantics. */
export function v2SortLibraryEntries(
  entries: readonly V2LibraryEntry[],
  sort: V2LibrarySort
): V2LibraryEntry[] {
  return [...entries].sort((left, right) => {
    if (sort === "name")
      return left.name.localeCompare(right.name, undefined, {
        numeric: true,
        sensitivity: "base",
      })
    if (sort === "size") {
      const size = (entry: V2LibraryEntry) =>
        entry.source === "ditto" ? entry.artifact.sizeBytes : 0
      const bySize = size(right) - size(left)
      if (bySize) return bySize
    }
    return (
      right.activityAt - left.activityAt || left.key.localeCompare(right.key)
    )
  })
}

export function v2LibraryEntryMatchesTypes(
  entry: V2LibraryEntry,
  types: ReadonlySet<V2LibraryTypeFilter>
): boolean {
  return types.size === 0 || types.has(entry.fileType as V2LibraryTypeFilter)
}

export function v2LibraryEntryMatchesQuery(
  entry: V2LibraryEntry,
  query: string
): boolean {
  const term = query.trim().toLowerCase()
  if (!term) return true
  const haystack =
    entry.source === "ditto"
      ? [
          entry.artifact.title,
          entry.artifact.path,
          entry.artifact.originalFilename,
        ]
      : [entry.item.name]
  return haystack.filter(Boolean).join(" ").toLowerCase().includes(term)
}

/**
 * "Opened 2h ago", "Edited yesterday", "Created Sep 3" — the Last activity
 * column. Sentence-shaped, so it takes `t`.
 */
export function formatV2LibraryActivity(
  entry: Pick<V2LibraryEntry, "activityAt" | "activityKind">,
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
