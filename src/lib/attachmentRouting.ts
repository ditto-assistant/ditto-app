/**
 * Attachment routing: which lane a picked file belongs in, and what content
 * type it is sent as.
 *
 * Shared by every entry point that can hand Ditto a file — the main composer's
 * pickers and drag-drop, the unified attach menu, and the private "ask Ditto"
 * rail on a connector chat. One implementation on purpose: routing on WHICH
 * control produced a file is unsafe, because `<input accept>` is a hint rather
 * than a guarantee and Android's document picker ignores it outright, so the
 * "document" picker hands back PNG screenshots. Two implementations of that
 * rule would eventually disagree, and the disagreement would ship a screenshot
 * labelled application/pdf, which fails the entire turn rather than one
 * attachment.
 */

import { DOCX_CONTENT_TYPE, validateDocxFilename } from "@/lib/docxFile"
import { getErrorMessage } from "@/types/errors"
import {
  isAudioFile,
  isCsvFile,
  isDocxFile,
  isImageFile,
  isMarkdownFile,
  isPDFFile,
  isPlainTextFile,
  validateFileSizeCallback,
} from "@/lib/utils"

/** A document after upload, as the prompt input part references it. */
export type UploadedDocumentContentType =
  | "application/pdf"
  | "text/markdown"
  | "text/csv"
  | "application/json"
  | "application/x-subrip"
  | "text/vtt"
  | typeof DOCX_CONTENT_TYPE

const isNativeJSON = (file: File) =>
  file.type === "application/json" && /[.]json$/i.test(file.name)

/** Gives a .json file its own type, which many systems leave out. */
export const withJSONType = (file: File): File =>
  /\.json$/i.test(file.name) &&
  [
    "",
    "application/json",
    "text/json",
    "text/plain",
    "application/octet-stream",
  ].includes(file.type)
    ? new File([file], file.name, {
        type: "application/json",
        lastModified: file.lastModified,
      })
    : file

/**
 * Plain text is sent as Markdown, which every account can attach and the model
 * reads word for word. The server takes `text/plain` only behind a flag. The
 * file keeps its own name.
 */
const plainTextAsMarkdown = (file: File) =>
  new File([file], file.name, {
    type: "text/markdown",
    lastModified: file.lastModified,
  })

function subtitleType(file: File) {
  const mime = file.type.split(";")[0]?.trim().toLowerCase()
  if (mime === "text/vtt") return "text/vtt"
  if (mime === "text/srt" || mime === "application/x-subrip")
    return "application/x-subrip"
  if (/\.srt$/i.test(file.name)) return "application/x-subrip"
  if (/\.vtt$/i.test(file.name)) return "text/vtt"
  return null
}

export function isMarkdownContentType(contentType: string): boolean {
  const normalized = contentType.trim().toLowerCase().split(";")[0] ?? ""
  return normalized === "text/markdown" || normalized === "text/x-markdown"
}

// Returns the document content type to send as the attachment's `type`, or null
// when the file is not a document at all.
//
// Returning null matters: this value becomes `metadata.input[].type` verbatim,
// and the backend's PDF encoder base64s whatever bytes it downloads into a
// `data:application/pdf` part WITHOUT sniffing them. Defaulting an unrecognized
// file to "application/pdf" therefore ships a corrupt PDF that makes the
// provider reject the ENTIRE turn, not just the attachment. Never guess PDF —
// routeAttachmentFiles should have kept non-documents out of this lane, and if
// one still arrives the caller surfaces an upload failure instead of lying.
export function documentContentTypeFor(
  file: File,
  responseContentType: string
): UploadedDocumentContentType | null {
  if (isNativeJSON(file)) return "application/json"
  const subtitle = subtitleType(file)
  if (subtitle) return subtitle
  if (isMarkdownContentType(responseContentType) || isMarkdownFile(file)) {
    return "text/markdown"
  }
  const normalizedResponseType =
    responseContentType.trim().toLowerCase().split(";")[0] ?? ""
  if (normalizedResponseType === "text/csv" || isCsvFile(file)) {
    return "text/csv"
  }
  if (isDocxFile(file)) return DOCX_CONTENT_TYPE
  if (normalizedResponseType === "application/pdf" || isPDFFile(file)) {
    return "application/pdf"
  }
  return null
}

/** Which lane each picked file belongs in, plus why anything was rejected. */
export type AttachmentRouting = {
  images: File[]
  documents: File[]
  audios: File[]
  /** Files of a kind Ditto never accepts (e.g. a .zip). */
  unsupported: File[]
  /** Supported kinds the SELECTED MODEL can't take. */
  unsupportedImageCount: number
  unsupportedDocumentCount: number
  unsupportedAudioCount: number
  /** .docx files rejected because the docx flag is off for this account. */
  docxDisabledCount: number
  subtitlesDisabledCount: number
}

export type AttachmentRoutingCapabilities = {
  supportsImageInput: boolean
  supportsFileInput: boolean
  supportsAudioInput: boolean
  jsonInspected?: boolean
  docxEnabled: boolean
  subtitlesEnabled?: boolean
}

/** The document formats `routeAttachmentFiles` accepts for this account, for
 *  telling someone what to pick instead. Format names are not translated. */
export function supportedDocumentFormats(
  capabilities: Pick<
    AttachmentRoutingCapabilities,
    "docxEnabled" | "jsonInspected" | "subtitlesEnabled"
  >
): string[] {
  return [
    "PDF",
    "Markdown",
    "TXT",
    "CSV",
    ...(capabilities.docxEnabled ? ["DOCX"] : []),
    ...(capabilities.jsonInspected ? ["JSON"] : []),
    ...(capabilities.subtitlesEnabled ? ["SRT", "VTT"] : []),
  ]
}

/**
 * Routes picked files into lanes by their ACTUAL type.
 *
 * Every attachment entry point (file picker, drag-drop) must go through this.
 * Routing on which control was used is unsafe: `<input accept>` is a hint, not
 * a guarantee, and Android's system document picker ignores it outright — so
 * the "document" picker hands back PNG screenshots. Those used to land in the
 * document lane and get labeled application/pdf, which failed the whole turn.
 *
 * `onFileError` reports per-file problems (a malformed .docx name) as they're
 * found; counts are returned so the caller can summarize the rest in one toast
 * per category.
 *
 * Deliberately SYNCHRONOUS: attaching a file must not be deferred by a
 * microtask. Deep .docx inspection is the only async check and lives in
 * validateDocxDocuments, which callers invoke only when a .docx is present.
 */
export function routeAttachmentFiles(
  files: File[],
  capabilities: AttachmentRoutingCapabilities,
  onFileError: (message: string) => void
): AttachmentRouting {
  const routing: AttachmentRouting = {
    images: [],
    documents: [],
    audios: [],
    unsupported: [],
    unsupportedImageCount: 0,
    unsupportedDocumentCount: 0,
    unsupportedAudioCount: 0,
    docxDisabledCount: 0,
    subtitlesDisabledCount: 0,
  }

  for (const picked of files) {
    if (!validateFileSizeCallback(picked)) continue
    const file =
      isPlainTextFile(picked) && !subtitleType(picked)
        ? plainTextAsMarkdown(picked)
        : picked

    const wordFormatError = validateDocxFilename(file)
    if (wordFormatError) {
      onFileError(wordFormatError)
      continue
    }

    if (subtitleType(file)) {
      if (!capabilities.subtitlesEnabled) routing.subtitlesDisabledCount += 1
      else if (!capabilities.supportsFileInput)
        routing.unsupportedDocumentCount += 1
      else routing.documents.push(file)
      continue
    }

    // Images first: an image is an image no matter which control produced it.
    if (isImageFile(file)) {
      if (capabilities.supportsImageInput) routing.images.push(file)
      else routing.unsupportedImageCount += 1
      continue
    }

    if (
      isPDFFile(file) ||
      isMarkdownFile(file) ||
      isCsvFile(file) ||
      (capabilities.jsonInspected && isNativeJSON(file)) ||
      isDocxFile(file)
    ) {
      // Gate the DOCX feature flag before model file-input support so accounts
      // without docx_artifacts see the feature-disabled reason rather than a
      // misleading model-capability message.
      if (isDocxFile(file) && !capabilities.docxEnabled) {
        routing.docxDisabledCount += 1
        continue
      }
      if (!capabilities.supportsFileInput) {
        routing.unsupportedDocumentCount += 1
        continue
      }
      routing.documents.push(file)
      continue
    }

    if (isAudioFile(file)) {
      if (capabilities.supportsAudioInput) routing.audios.push(file)
      else routing.unsupportedAudioCount += 1
      continue
    }

    routing.unsupported.push(file)
  }

  return routing
}

/** Whether chat takes this kind of text file, whatever the file holds. */
export function isAttachableText(
  file: File,
  capabilities: Pick<AttachmentRoutingCapabilities, "jsonInspected">
): boolean {
  const typed = withJSONType(file)
  if (isNativeJSON(typed)) return !!capabilities.jsonInspected
  return isMarkdownFile(typed) || isPlainTextFile(typed) || isCsvFile(typed)
}

/** True when `documents` contains a .docx needing async structural validation. */
export function needsDocxValidation(documents: File[]): boolean {
  return documents.some(isDocxFile)
}

/**
 * Drops .docx files that fail deep validation, reporting each. Call ONLY when
 * needsDocxValidation is true — awaiting it unconditionally would defer every
 * attachment by a microtask.
 */
export async function validateDocxDocuments(
  documents: File[],
  onFileError: (message: string) => void
): Promise<File[]> {
  // The parser is only needed once someone attaches a Word document. Failing to
  // load it says nothing about the files, so it gets its own message.
  const docx = await import("@/lib/docx").catch((error: unknown) => {
    console.warn("[attachments] Word document check unavailable", error)
    return null
  })
  const valid: File[] = []
  for (const file of documents) {
    if (!isDocxFile(file)) {
      valid.push(file)
      continue
    }
    if (!docx) {
      onFileError(
        `Couldn't check ${file.name}. Check your connection and attach it again.`
      )
      continue
    }
    try {
      await docx.validateDocxFileAsync(file)
      valid.push(file)
    } catch (error) {
      onFileError(getErrorMessage(error))
    }
  }
  return valid
}
