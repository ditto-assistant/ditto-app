import type {
  AgentArtifact,
  AgentArtifactAttachment,
} from "@/api/agentArtifacts"
import { DOCX_CONTENT_TYPE } from "@/lib/docxFile"

export type ArtifactDisplayKind =
  | "html"
  | "markdown"
  | "csv"
  | "pdf"
  | "document"
  | "image"
  | "video"
  | "audio"
  | "external"
  | "unknown"

export type ArtifactSourceKind =
  | "html"
  | "markdown"
  | "csv"
  | "pdf"
  | "document"
  | "image"
  | "video"
  | "audio"
  | "external"
  | "unknown"

export type ArtifactViewerCapabilities = {
  canReadContent: boolean
  canUseArtifactAssistant: boolean
  shouldShowDocumentChrome: boolean
  shouldShowLineCount: boolean
  shouldShowViewerPath: boolean
}

export type ArtifactActionCapabilities = {
  canReadContent: boolean
  canEdit: boolean
  canCopy: boolean
  canDownloadMarkdown: boolean
  canDownloadPdf: boolean
  canDownloadCsv: boolean
  /**
   * The stored file itself (image, PDF, audio, HTML, DOCX, attachment) can be
   * saved through the authenticated content route. Markdown and CSV keep their
   * export menu instead; bookmarks and URL-only rows have no stored body.
   */
  canDownloadFile: boolean
  canPublish: boolean
  canSmartName: boolean
}

export type ArtifactCapabilities = ArtifactViewerCapabilities &
  ArtifactActionCapabilities

const imageFileTypes = new Set(["png", "jpg", "jpeg", "webp", "gif"])
const audioFileTypes = new Set([
  "aac",
  "flac",
  "m4a",
  "mp3",
  "mp4",
  "mpga",
  "oga",
  "ogg",
  "opus",
  "pcm",
  "wav",
  "weba",
  "webm",
])

export const artifactExtension = (artifact: AgentArtifact) => {
  const source = artifact.originalFilename || artifact.path || artifact.title
  const match = source.toLowerCase().match(/\.([a-z0-9]+)(?:[?#].*)?$/)
  return match?.[1] ?? ""
}

export const attachmentExtension = (
  attachment?: AgentArtifactAttachment | null
) => {
  const source =
    attachment?.filename || attachment?.url || attachment?.fileURL || ""
  const match = source.toLowerCase().match(/\.([a-z0-9]+)(?:[?#].*)?$/)
  return match?.[1] ?? ""
}

export const isBookmarkArtifact = (artifact: AgentArtifact) =>
  artifact.artifactType === "bookmark" || artifact.fileType === "bookmark"

export const isImageAttachment = (
  attachment?: AgentArtifactAttachment | null
) => {
  if (!attachment) return false
  const contentType = attachment.contentType.toLowerCase()
  const fileType = attachment.fileType.toLowerCase()
  return (
    contentType.startsWith("image/") ||
    imageFileTypes.has(fileType) ||
    imageFileTypes.has(attachmentExtension(attachment))
  )
}

/** An image Ditto made, as opposed to one the user uploaded. */
export const isGeneratedImageArtifact = (artifact: {
  artifactType?: string
}): boolean => artifact.artifactType === "image_generation"

export const isImageArtifact = (
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment | null
) =>
  isGeneratedImageArtifact(artifact) ||
  artifact.contentType.toLowerCase().startsWith("image/") ||
  imageFileTypes.has(artifact.fileType.toLowerCase()) ||
  imageFileTypes.has(artifactExtension(artifact)) ||
  isImageAttachment(attachment)

export const isPdfArtifact = (artifact: AgentArtifact) =>
  artifact.contentType.toLowerCase().includes("application/pdf") ||
  artifact.fileType.toLowerCase() === "pdf" ||
  artifactExtension(artifact) === "pdf"

export const isDocxArtifact = (artifact: AgentArtifact) => {
  const contentType = artifact.contentType.toLowerCase().split(";")[0]?.trim()
  return (
    contentType === DOCX_CONTENT_TYPE ||
    artifact.fileType.toLowerCase() === "docx" ||
    artifactExtension(artifact) === "docx"
  )
}

/**
 * An Excel file, or a workbook the Library stores as text with metadata. List
 * rows come without that metadata, but a workbook's title ends in .xlsx.
 */
export const isSpreadsheetArtifact = (artifact: AgentArtifact) =>
  artifact.metadata?.workbookFormat === "xlsx" ||
  artifactExtension(artifact) === "xlsx" ||
  (isMarkdownArtifact(artifact) && /\.xlsx$/i.test(artifact.title))

export const isGeneratedPdfArtifact = (artifact: AgentArtifact) => {
  if (!isPdfArtifact(artifact)) return false
  const metadata = artifact.metadata as Record<string, unknown> | undefined
  return (
    metadata?.generatedFrom === "html" ||
    metadata?.sourceContentType === "text/html"
  )
}

export const isVideoArtifact = (
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment | null
) =>
  [artifact.contentType, attachment?.contentType].some((type) =>
    type?.trim().toLowerCase().startsWith("video/")
  )

export const isAudioArtifact = (artifact: AgentArtifact) => {
  // MP4/WebM can contain audio or video. A declared video MIME wins over the
  // legacy extension fallback; audio and old untyped MP4 rows keep that route.
  if (isVideoArtifact(artifact)) return false
  const contentType = artifact.contentType.toLowerCase()
  const fileType = artifact.fileType.toLowerCase()
  return (
    contentType.startsWith("audio/") ||
    fileType.startsWith("audio/") ||
    audioFileTypes.has(fileType) ||
    audioFileTypes.has(artifactExtension(artifact))
  )
}

export const isMarkdownArtifact = (artifact: AgentArtifact) =>
  artifact.artifactType === "markdown" || artifact.fileType === "markdown"

/** Text artifact types the backend's create endpoint stores as text. */
export type CreatableTextArtifactType = "markdown" | "html" | "csv"

/**
 * The `artifactType` to send when creating a text artifact from a file name.
 * The backend creates text artifacts only as markdown (`.md`), HTML or CSV and
 * rejects any other type, including "document" (DITTO-847). Returns undefined
 * for text it cannot store; callers must not send those (see
 * `uploadArtifactPlan`).
 */
export function creatableTextArtifactType(
  extension: string | undefined
): CreatableTextArtifactType | undefined {
  switch (extension?.trim().toLowerCase()) {
    case "md":
    case "markdown":
      return "markdown"
    case "html":
    case "htm":
      return "html"
    case "csv":
      return "csv"
    default:
      return undefined
  }
}

const textUploadExtensions = new Set([
  "css",
  "csv",
  "html",
  "js",
  "json",
  "md",
  "ts",
  "txt",
])

export type UploadArtifactPlan =
  | { encoding: "text"; artifactType: CreatableTextArtifactType }
  | { encoding: "binary"; artifactType: "image" | "attachment" }
  | { encoding: "unsupported" }

/**
 * How to send a Library upload. Text the backend cannot store (anything but
 * markdown, HTML or CSV) is "unsupported": sending it without a type makes the
 * backend default to markdown and fail the non-`.md` path with a 500.
 */
export function uploadArtifactPlan(
  fileName: string,
  mimeType: string
): UploadArtifactPlan {
  const extension = fileName.includes(".")
    ? (fileName.split(".").pop() ?? "").trim().toLowerCase()
    : ""
  const isText =
    mimeType.startsWith("text/") || textUploadExtensions.has(extension)
  if (!isText)
    return {
      encoding: "binary",
      artifactType: mimeType.startsWith("image/") ? "image" : "attachment",
    }
  const artifactType = creatableTextArtifactType(extension)
  return artifactType
    ? { encoding: "text", artifactType }
    : { encoding: "unsupported" }
}

/**
 * A tab-separated file. The Library stores it as a text document
 * ("rows.tsv.md"); a `.tsv` attachment has no readable text to show as a table.
 */
export const isTsvArtifact = (artifact: AgentArtifact) =>
  isMarkdownArtifact(artifact) &&
  /\.tsv(\.md)?(?:[?#].*)?$/i.test(
    artifact.originalFilename || artifact.path || artifact.title
  )

// Filename endings are included so `.csv` files stored under the markdown
// file type still get the spreadsheet display route: Ditto Code outputs keep
// the bare `.csv` name, and the artifacts tool wraps documents as `.csv.md`.
export const isCsvArtifact = (artifact: AgentArtifact) => {
  if (isTsvArtifact(artifact)) return true
  if (
    artifact.contentType.toLowerCase().split(";")[0]?.trim() === "text/csv" ||
    artifact.fileType.toLowerCase() === "csv"
  ) {
    return true
  }
  const source = (
    artifact.originalFilename ||
    artifact.path ||
    artifact.title
  ).toLowerCase()
  return /\.csv(\.md)?(?:[?#].*)?$/.test(source)
}

// A whole page, bare or as the only thing in a code fence.
const wholeHtmlPage =
  /^(?:```html?[ \t]*\r?\n\s*)?(?:<!doctype html[^>]*>|<html[\s>])[\s\S]*<\/html>\s*(?:```)?$/i

/**
 * An HTML page stored in a Markdown file: a legacy `.html.md` wrapper, or a
 * document whose text was replaced with a page. Read as Markdown, a page is
 * only a wall of code (FB-31).
 */
export const isHtmlWrappedArtifact = (
  artifact: AgentArtifact,
  content: string
) => {
  const path = (artifact.path || artifact.title || "").toLowerCase()
  const text = content.trim()
  return (
    ((path.endsWith(".html.md") || path.endsWith(".htm.md")) &&
      text.startsWith("```htm")) ||
    (isMarkdownArtifact(artifact) && wholeHtmlPage.test(text))
  )
}

export const isHtmlArtifact = (artifact: AgentArtifact) => {
  const contentType = artifact.contentType.toLowerCase().split(";")[0]?.trim()
  const fileType = artifact.fileType.toLowerCase()
  const extension = artifactExtension(artifact)
  return (
    artifact.artifactType === "html" ||
    contentType === "text/html" ||
    fileType === "html" ||
    extension === "html" ||
    extension === "htm"
  )
}

/**
 * Only hand the browser a URL it can actually navigate to. Artifact metadata
 * is server-supplied, so a `javascript:` or `data:` value must never reach an
 * `href`, `src` or `window.open`.
 */
export const safeBrowserURL = (value: string | undefined): string => {
  if (!value) return ""
  try {
    const base =
      typeof window === "undefined"
        ? "https://localhost/"
        : window.location.href
    const url = new URL(value, base)
    return ["http:", "https:", "blob:"].includes(url.protocol) ? url.href : ""
  } catch {
    return ""
  }
}

/**
 * A link out of the app: an absolute web address, or "". Metadata such as
 * `repoUrl` and `serviceUrl` can be set by anyone who can write to the Space,
 * so it can hold any type and any scheme (DITTO-972).
 */
export const safeExternalURL = (value: unknown): string => {
  if (typeof value !== "string") return ""
  try {
    const url = new URL(value)
    return ["http:", "https:"].includes(url.protocol) ? url.href : ""
  } catch {
    return ""
  }
}

/**
 * Sandbox that runs artifact HTML in an opaque origin. Use it for inline
 * `srcdoc` content and generic preview URLs; `htmlFrameSandbox` reserves the
 * own-origin exception for recognized Ditto Code deployment URLs. Without it
 * an app-origin frame could run as the app: with `allow-scripts`
 * the artifact could then read the app's storage (including the Firebase
 * refresh token) and remove its own sandbox (DITTO-400).
 */
export const OPAQUE_HTML_FRAME_SANDBOX =
  "allow-forms allow-modals allow-popups allow-scripts"

/**
 * Own-origin sandbox for recognized Ditto Code deployment URLs. Full-stack
 * apps need their origin for relative `fetch` calls, storage and cookies.
 * Generic external previews stay opaque, including after self-navigation.
 */
export const CROSS_ORIGIN_HTML_FRAME_SANDBOX =
  "allow-forms allow-modals allow-popups allow-same-origin allow-scripts"

/**
 * `value` when it is an http(s) URL on a different origin from the app;
 * "" otherwise. This origin check alone does not grant `allow-same-origin`.
 * `javascript:`,
 * `data:` and `blob:` URLs, relative paths and app-origin URLs are refused.
 */
export const crossOriginFrameURL = (value: string | undefined): string => {
  const safe = safeBrowserURL(value)
  if (!safe) return ""
  const url = new URL(safe)
  if (url.protocol !== "http:" && url.protocol !== "https:") return ""
  if (typeof window !== "undefined" && url.origin === window.location.origin) {
    return ""
  }
  return url.href
}

// Cloud Run's URL for a Ditto Code deployment: the backend names each service
// `ditto-app-<12 hex>`. This recognizes the supported deployment URL shape;
// it does not verify who deployed it. Only these full-stack URLs keep their
// own origin for compatibility. Other preview URLs remain opaque even when
// their initial address is cross-origin, because a frame can self-navigate.
const DEPLOYED_APP_HOST =
  /^ditto-app-[a-f0-9]{12}(?:-[a-z0-9-]+)?\.(?:[a-z0-9-]+\.)*run\.app$/

/**
 * `value` when it matches the supported https Ditto Code deployment URL shape;
 * "" otherwise. This is not proof of deployment ownership.
 */
export const deployedAppFrameURL = (value: string | undefined): string => {
  const safe = crossOriginFrameURL(value)
  if (!safe) return ""
  const url = new URL(safe)
  return url.protocol === "https:" && DEPLOYED_APP_HOST.test(url.hostname)
    ? url.href
    : ""
}

/** Generic HTML previews stay opaque; supported full-stack apps keep their origin. */
export const htmlFrameSandbox = (src: string): string =>
  deployedAppFrameURL(src)
    ? CROSS_ORIGIN_HTML_FRAME_SANDBOX
    : OPAQUE_HTML_FRAME_SANDBOX

/** Preserve the legacy viewer's exports without widening V2 iframe permissions. */
export const legacyHtmlFrameSandbox = (src = ""): string =>
  `${htmlFrameSandbox(src)} allow-downloads`

/**
 * The best URL for showing or downloading a file, preferring a render-ready
 * preview over the raw original.
 */
export const artifactOpenURL = (
  artifact?: {
    previewURL?: string
    fileURL?: string
    downloadURL?: string
  } | null,
  attachment?: {
    previewURL?: string
    fileURL?: string
    url?: string
  } | null,
  options?: { preferSigned?: boolean }
): string => {
  if (!artifact) return ""
  if (options?.preferSigned) {
    return safeBrowserURL(
      artifact.downloadURL ||
        attachment?.url ||
        artifact.previewURL ||
        attachment?.previewURL ||
        artifact.fileURL ||
        attachment?.fileURL
    )
  }
  return safeBrowserURL(
    artifact.previewURL ||
      attachment?.previewURL ||
      artifact.fileURL ||
      attachment?.fileURL ||
      artifact.downloadURL ||
      attachment?.url
  )
}

export const hasArtifactOpenURL = (
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment | null
) =>
  !!(
    artifact.downloadURL ||
    artifact.fileURL ||
    attachment?.url ||
    attachment?.fileURL ||
    artifact.previewURL ||
    attachment?.previewURL
  )

export const artifactDisplayKind = (
  artifact: AgentArtifact,
  options: {
    content?: string
    attachment?: AgentArtifactAttachment | null
  } = {}
): ArtifactDisplayKind => {
  // Display routing is ordered from most specific container semantics to the
  // generic URL fallback. Keep HTML wrappers before Markdown, and native PDFs
  // before accidental editable/source metadata.
  if (isHtmlWrappedArtifact(artifact, options.content ?? "")) return "html"
  if (isHtmlArtifact(artifact)) return "html"
  if (isPdfArtifact(artifact)) return "pdf"
  if (isDocxArtifact(artifact)) return "document"
  if (isVideoArtifact(artifact, options.attachment)) return "video"
  if (isImageArtifact(artifact, options.attachment)) return "image"
  if (isAudioArtifact(artifact)) return "audio"
  // CSV outranks markdown so legacy `.csv`-as-markdown rows display as tables.
  if (isCsvArtifact(artifact)) return "csv"
  if (isMarkdownArtifact(artifact)) return "markdown"
  if (hasArtifactOpenURL(artifact, options.attachment)) return "external"
  return "unknown"
}

export const artifactSourceKind = (
  artifact: AgentArtifact,
  options: {
    content?: string
    attachment?: AgentArtifactAttachment | null
  } = {}
): ArtifactSourceKind => {
  // Source routing answers "what can be edited/exported as source?" A wrapped
  // HTML app is still a Markdown file, even though its display route is HTML.
  if (isHtmlWrappedArtifact(artifact, options.content ?? "")) return "markdown"
  if (isGeneratedPdfArtifact(artifact)) return "html"
  if (isHtmlArtifact(artifact)) return "html"
  if (isPdfArtifact(artifact)) return "pdf"
  if (isDocxArtifact(artifact)) return "document"
  if (isVideoArtifact(artifact, options.attachment)) return "video"
  if (isImageArtifact(artifact, options.attachment)) return "image"
  if (isAudioArtifact(artifact)) return "audio"
  if (isCsvArtifact(artifact)) return "csv"
  if (isMarkdownArtifact(artifact)) return "markdown"
  if (hasArtifactOpenURL(artifact, options.attachment)) return "external"
  return "unknown"
}

export const artifactViewerCapabilities = (
  artifact: AgentArtifact,
  options: {
    content?: string
    attachment?: AgentArtifactAttachment | null
    readLoading?: boolean
    readError?: boolean
    truncated?: boolean
    saving?: boolean
    assistantApplying?: boolean
    readerMode?: boolean
  } = {}
): ArtifactViewerCapabilities => {
  const displayKind = artifactDisplayKind(artifact, options)
  const sourceKind = artifactSourceKind(artifact, options)
  const markdownSource = sourceKind === "markdown"
  const textSource =
    markdownSource || sourceKind === "html" || sourceKind === "csv"
  const documentSource = textSource && displayKind !== "pdf"
  const image = displayKind === "image"
  const document = displayKind === "document"
  const canReadContent = textSource || document
  const readBusy = !!options.readLoading
  const readUnavailable = !!options.readError || !!options.truncated
  const assistantBusy = !!options.saving || !!options.assistantApplying

  return {
    canReadContent,
    canUseArtifactAssistant:
      !options.readerMode &&
      !assistantBusy &&
      (((textSource || document) &&
        canReadContent &&
        !readBusy &&
        !readUnavailable) ||
        image),
    shouldShowDocumentChrome: documentSource || document,
    shouldShowLineCount:
      !document && !isBookmarkArtifact(artifact) && documentSource,
    shouldShowViewerPath: (documentSource || document) && !!artifact.path,
  }
}

export const artifactActionCapabilities = (
  artifact: AgentArtifact,
  options: {
    content?: string
    attachment?: AgentArtifactAttachment | null
  } = {}
): ArtifactActionCapabilities => {
  const displayKind = artifactDisplayKind(artifact, options)
  const sourceKind = artifactSourceKind(artifact, options)
  const markdownSource = sourceKind === "markdown"
  const csvSource = sourceKind === "csv"
  const textSource = markdownSource || sourceKind === "html" || csvSource
  const image = displayKind === "image"
  const document = displayKind === "document"

  return {
    canReadContent: textSource || document,
    canEdit: document || (textSource && artifact.editable),
    canCopy: textSource,
    canDownloadMarkdown: markdownSource,
    canDownloadPdf: markdownSource,
    canDownloadCsv: csvSource,
    canDownloadFile:
      !markdownSource &&
      !csvSource &&
      !isBookmarkArtifact(artifact) &&
      (!!artifact.storageKey ||
        (sourceKind !== "external" && sourceKind !== "unknown")),
    // Publishable source kinds: markdown, HTML, image, and CSV. The share flow
    // renders CSV server-side as an HTML table (phase 3 of #1885).
    canPublish: markdownSource || sourceKind === "html" || image || csvSource,
    // A bookmark is a saved exchange titled from its own message. The server
    // refuses to name one, and it has no rename to fall back on.
    canSmartName: !isBookmarkArtifact(artifact),
  }
}

export const artifactCapabilities = (
  artifact: AgentArtifact,
  options: {
    content?: string
    attachment?: AgentArtifactAttachment | null
    readLoading?: boolean
    readError?: boolean
    truncated?: boolean
    saving?: boolean
    assistantApplying?: boolean
    readerMode?: boolean
  } = {}
): ArtifactCapabilities => {
  return {
    ...artifactViewerCapabilities(artifact, options),
    ...artifactActionCapabilities(artifact, options),
  }
}

/**
 * Human label for an artifact's kind, shared by the production artifacts modal
 * and the V2 file details dialog so both name a file the same way.
 * Pass attachment context only when it is the read result for this artifact.
 */
export const getArtifactKindLabel = (
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment | null
): string => {
  if (artifact.artifactType === "bookmark" || artifact.fileType === "bookmark")
    return "Bookmark"
  if (isGeneratedImageArtifact(artifact)) return "Generated image"
  if (isImageArtifact(artifact)) return "Image"
  if (isPdfArtifact(artifact)) return "PDF"
  if (isDocxArtifact(artifact)) return "Word document"
  if (isSpreadsheetArtifact(artifact)) return "Spreadsheet"
  if (isVideoArtifact(artifact, attachment)) return "Video"
  if (isAudioArtifact(artifact)) return "Audio"
  if (isTsvArtifact(artifact)) return "TSV"
  if (isCsvArtifact(artifact)) return "CSV"
  if (artifact.artifactType === "attachment") {
    return artifact.fileType === "markdown"
      ? "Markdown attachment"
      : "Attachment"
  }
  if (artifact.fileType === "markdown") return "Markdown"
  return artifact.fileType || "File"
}
