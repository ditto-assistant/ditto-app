/**
 * What a Word file is and whether its name is one Ditto takes. Kept apart from
 * `docx.ts`, whose parser and unzip code load with the first Word document
 * rather than with the app.
 */
export const DOCX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
export const DOCX_MAX_COMPRESSED_BYTES = 25 * 1024 * 1024
export const DOCX_WORKER_TIMEOUT_MS = 10_000

export class DocxValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "DocxValidationError"
  }
}

export const validateDocxFilename = (file: Pick<File, "name" | "type">) => {
  const name = file.name.toLowerCase()
  if (name.endsWith(".docm")) {
    return "Macro-enabled .docm files are not supported. Save a clean .docx copy first."
  }
  if (name.endsWith(".doc")) {
    return "Legacy .doc files are not supported. Save the document as .docx first."
  }
  if (!name.endsWith(".docx")) return null
  return ""
}
