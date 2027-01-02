import { safeBrowserURL } from "@/lib/artifactTypes"

type WorkbookRecord = {
  title?: string
  path?: string
  fileType?: string
  metadata?: Record<string, unknown>
}

/** The media type of an .xlsx file. */
export const XLSX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

/**
 * A Library spreadsheet is stored as a Markdown record that points at its
 * uploaded .xlsx. Only a full read carries the metadata that proves it, so
 * this says which rows are worth that read.
 */
export const mayBeWorkbookRecord = (artifact: WorkbookRecord): boolean =>
  artifact.metadata?.workbookFormat === "xlsx" ||
  (/^(markdown|md)$/i.test(artifact.fileType ?? "") &&
    (/\.xlsx$/i.test(artifact.title ?? "") ||
      (artifact.path ?? "").startsWith("workbooks/")))

/** The text every saved spreadsheet starts with, up to its cells. */
const RECORD_START =
  /^# [^\n]*\n\n(?:\[workbook-source\]: https?:\/\/\S+\n\n)?Excel workbook\. Download: (https?:\/\/\S+)\n\n```json\n\{/

/**
 * Whether a file that was read in full is a Library spreadsheet. A copy has no
 * metadata, so its text has to prove it: the exact record a save writes, with
 * nothing added after the cells, or no text yet.
 */
export const isWorkbookRecord = (
  artifact: WorkbookRecord,
  content: string | undefined,
  truncated = false
): boolean => {
  if (artifact.metadata?.workbookFormat === "xlsx") return true
  if (content === undefined || !mayBeWorkbookRecord(artifact)) return false
  if (content === "")
    return (
      !truncated &&
      /\.xlsx$/i.test(artifact.title ?? "") &&
      /^workbooks\/|\.xlsx\.md$/i.test(artifact.path ?? "")
    )
  return (
    RECORD_START.test(content) &&
    (truncated || content.trimEnd().endsWith("\n```"))
  )
}

/** The uploaded .xlsx behind a workbook record, or "" when it has none yet. */
export const workbookSourceURL = (
  content: string | undefined,
  metadata: Record<string, unknown> | undefined
): string =>
  safeBrowserURL(
    content?.match(/^\[workbook-source\]: (https?:\/\/\S+)$/m)?.[1]
  ) ||
  (typeof metadata?.workbookFileURL === "string"
    ? safeBrowserURL(metadata.workbookFileURL)
    : "") ||
  // A copy of an uploaded .xlsx that was never edited names it only here.
  safeBrowserURL(content?.match(RECORD_START)?.[1])
