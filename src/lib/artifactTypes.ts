import type {
  AgentArtifact,
  AgentArtifactAttachment,
} from "@/api/agentArtifacts"

export type ArtifactDisplayKind =
  | "html"
  | "markdown"
  | "pdf"
  | "image"
  | "audio"
  | "external"
  | "unknown"

export type ArtifactSourceKind =
  | "html"
  | "markdown"
  | "pdf"
  | "image"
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
  canPublish: boolean
}

export type ArtifactCapabilities = ArtifactViewerCapabilities &
  ArtifactActionCapabilities

const imageFileTypes = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg"])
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

export const isImageArtifact = (
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment | null
) =>
  artifact.artifactType === "image_generation" ||
  artifact.contentType.toLowerCase().startsWith("image/") ||
  imageFileTypes.has(artifact.fileType.toLowerCase()) ||
  imageFileTypes.has(artifactExtension(artifact)) ||
  isImageAttachment(attachment)

export const isSvgArtifact = (
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment | null
) => {
  const contentType = artifact.contentType.toLowerCase().split(";")[0]?.trim()
  const fileType = artifact.fileType.toLowerCase()
  const attachmentContentType = attachment?.contentType
    .toLowerCase()
    .split(";")[0]
    ?.trim()
  const attachmentFileType = attachment?.fileType.toLowerCase()
  return (
    contentType === "image/svg+xml" ||
    fileType === "svg" ||
    artifactExtension(artifact) === "svg" ||
    attachmentContentType === "image/svg+xml" ||
    attachmentFileType === "svg" ||
    attachmentExtension(attachment) === "svg"
  )
}

export const isSvgContent = (content?: string) => {
  const trimmed = content?.trimStart()
  if (!trimmed) return false
  return (
    trimmed.startsWith("<svg") ||
    /^<\?xml\b[\s\S]*?<svg\b/i.test(trimmed) ||
    /^```svg\s/i.test(trimmed)
  )
}

export const isPdfArtifact = (artifact: AgentArtifact) =>
  artifact.contentType.toLowerCase().includes("application/pdf") ||
  artifact.fileType.toLowerCase() === "pdf" ||
  artifactExtension(artifact) === "pdf"

export const isGeneratedPdfArtifact = (artifact: AgentArtifact) => {
  if (!isPdfArtifact(artifact)) return false
  const metadata = artifact.metadata as Record<string, unknown> | undefined
  return (
    metadata?.generatedFrom === "html" ||
    metadata?.sourceContentType === "text/html"
  )
}

export const isAudioArtifact = (artifact: AgentArtifact) => {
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
  artifact.artifactType === "markdown" ||
  artifact.fileType === "markdown" ||
  artifact.fileType === "md"

export const isHtmlWrappedArtifact = (
  artifact: AgentArtifact,
  content: string
) => {
  const path = (artifact.path || artifact.title || "").toLowerCase()
  return (
    (path.endsWith(".html.md") || path.endsWith(".htm.md")) &&
    content.trimStart().startsWith("```htm")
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
  if (
    isSvgArtifact(artifact, options.attachment) ||
    isSvgContent(options.content)
  )
    return "image"
  if (isHtmlWrappedArtifact(artifact, options.content ?? "")) return "html"
  if (isHtmlArtifact(artifact)) return "html"
  if (isPdfArtifact(artifact)) return "pdf"
  if (isImageArtifact(artifact, options.attachment)) return "image"
  if (isAudioArtifact(artifact)) return "audio"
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
  if (
    isSvgArtifact(artifact, options.attachment) ||
    isSvgContent(options.content)
  )
    return "image"
  if (isHtmlWrappedArtifact(artifact, options.content ?? "")) return "markdown"
  if (isGeneratedPdfArtifact(artifact)) return "html"
  if (isHtmlArtifact(artifact)) return "html"
  if (isPdfArtifact(artifact)) return "pdf"
  if (isImageArtifact(artifact, options.attachment)) return "image"
  if (isAudioArtifact(artifact)) return "audio"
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
  const textSource = markdownSource || sourceKind === "html"
  const documentSource = textSource && displayKind !== "pdf"
  const image = displayKind === "image"
  const canReadContent =
    textSource || isSvgArtifact(artifact, options.attachment)
  const readBusy = !!options.readLoading
  const readUnavailable = !!options.readError || !!options.truncated
  const assistantBusy = !!options.saving || !!options.assistantApplying

  return {
    canReadContent,
    canUseArtifactAssistant:
      !options.readerMode &&
      !assistantBusy &&
      ((textSource && canReadContent && !readBusy && !readUnavailable) ||
        image),
    shouldShowDocumentChrome: documentSource,
    shouldShowLineCount: !isBookmarkArtifact(artifact) && documentSource,
    shouldShowViewerPath: documentSource && !!artifact.path,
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
  const textSource = markdownSource || sourceKind === "html"
  const image = displayKind === "image"

  return {
    canReadContent: textSource,
    canEdit: textSource && artifact.editable,
    canCopy: textSource,
    canDownloadMarkdown: markdownSource,
    canDownloadPdf: markdownSource,
    canPublish: textSource || image,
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
