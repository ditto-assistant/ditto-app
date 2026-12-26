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
    : "")
