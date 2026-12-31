import type { AgentArtifact } from "@/api/agentArtifacts"
import { previewTitle } from "@/components/files/filePreviewChrome"
import { importedTextExtension } from "@/lib/artifactFileDownload"
import { isSpreadsheetArtifact } from "@/lib/artifactTypes"

const hasExplicitFileExtension = (base: string): boolean =>
  base.lastIndexOf(".") > 0 && /\.[A-Za-z][A-Za-z0-9_-]{0,11}$/.test(base)

const extensionOf = (base: string): string => base.slice(base.lastIndexOf("."))

/**
 * What the rename field starts with. Renaming edits the title people see, not
 * the storage path: a new document's path carries a generated ID.
 */
export function renameValue(file: AgentArtifact | undefined): string {
  return previewTitle(file)
}

/** The part of the rename field to select: the name, without its extension. */
export function renameSelection(value: string): [start: number, end: number] {
  return [
    0,
    hasExplicitFileExtension(value) ? value.lastIndexOf(".") : value.length,
  ]
}

/**
 * The path and title a typed name gives a file, or null when it changes
 * nothing or is not a name. The folder and the stored extension stay: a slash
 * is part of the name ("Notes 12/31"), and moving is "Move to folder…".
 */
export function renamedFile(
  file: AgentArtifact,
  nextName: string
): { path: string; title: string } | null {
  const shownName = renameValue(file)
  let trimmed = nextName.trim()
  // A spreadsheet's name always ends in .xlsx, as it does when it is saved.
  const isSpreadsheet = isSpreadsheetArtifact(file)
  if (isSpreadsheet && trimmed !== shownName) {
    const stem = trimmed.replace(/(\.md|\.xlsx)+$/i, "")
    trimmed = stem ? `${stem}.xlsx` : ""
  }
  if (!trimmed || trimmed === shownName) return null
  const currentPath = file.path
  const currentSlash = currentPath.lastIndexOf("/")
  const currentDir =
    currentSlash >= 0 ? currentPath.slice(0, currentSlash + 1) : ""
  const currentBase =
    currentSlash >= 0 ? currentPath.slice(currentSlash + 1) : currentPath
  const currentExt = hasExplicitFileExtension(currentBase)
    ? extensionOf(currentBase)
    : ""
  const importedExt = importedTextExtension(currentBase)

  // A path can't hold a slash inside a name. The server names downloads the
  // same way (renamedFilename in the backend).
  const base = trimmed.replace(/[\\/]/g, "-")
  let path = `${currentDir}${base}`
  const userProvidedExt = hasExplicitFileExtension(base)
  // An uploaded "notes.txt" is stored as "notes.txt.md": an extension that was
  // already in the name doesn't ask for a different file type. A stored image or
  // PDF never changes type with its name.
  const keepsShownExt =
    userProvidedExt &&
    (isSpreadsheet ||
      !file.editable ||
      extensionOf(base) === importedExt ||
      (hasExplicitFileExtension(shownName) &&
        extensionOf(base) === extensionOf(shownName))) &&
    extensionOf(base) !== currentExt
  if ((!userProvidedExt || keepsShownExt) && currentExt) {
    // Without a typed extension, a text file stays a ".txt" when downloaded.
    path = `${path}${userProvidedExt ? "" : importedExt}${currentExt}`
  }
  if (path === currentPath && trimmed === file.title) return null
  return { path, title: trimmed }
}
